import {extractionJob} from './hub.ts';

import {readFileSync} from 'node:fs';
import {createHash,randomBytes,scryptSync,timingSafeEqual} from 'node:crypto';
import type {IncomingMessage,ServerResponse} from 'node:http';
import type {DatabaseSync,SQLInputValue} from 'node:sqlite';
type Row=Record<string,any>;
type Actor={id:string;school:string;role:string};
type Access={identity:(req:IncomingMessage)=>Actor|undefined;origin:(req:IncomingMessage)=>string;attachment:(actor:Actor,id:string)=>Row|undefined};
type Config={school?:string;token?:string;maxPeriods?:number};
class OpsError extends Error{status:number;constructor(status:number,msg:string){super(msg);this.status=status;}}
function check(value:unknown,msg:string,status=400):asserts value{if(!value)throw new OpsError(status,msg);}
const uuid=()=>crypto.randomUUID(), now=()=>new Date().toISOString(), hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const clean=(s:unknown,n=200)=>typeof s==='string'?s.trim().slice(0,n):'';
const json=(s:string)=>JSON.parse(s||'null');
const weekdays=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
const validDate=(s:unknown)=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const validTime=(s:unknown)=>typeof s==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const createSecret=()=>randomBytes(24).toString('hex');
const secretHash=(p:string,s=createSecret())=>s+':'+scryptSync(p,s,64).toString('hex');
const passwordOK=(p:string,stored:string)=>p.length<=128&&timingSafeEqual(Buffer.from(stored),Buffer.from(secretHash(p,stored.split(':')[0])));
async function body(req:IncomingMessage){
 const chunks:Buffer[]=[];let length=0;
 for await(const item of req){const part=Buffer.from(item);length+=part.length;check(length<=7500000,'Request exceeds upload limit.',413);chunks.push(part);}
 try{const value=JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}');check(value&&typeof value==='object'&&!Array.isArray(value),'Expected an object.');return value as Row;}catch{throw new OpsError(400,'Invalid JSON request');}
}
export function createOperations(db:DatabaseSync,access:Access,config:Config={}){
 db.exec(readFileSync(new URL('./operations.sql',import.meta.url),'utf8'));
 const run=(s:string,...p:SQLInputValue[])=>db.prepare(s).run(...p);
 const get=(s:string,...p:SQLInputValue[])=>db.prepare(s).get(...p) as Row|undefined;
 const all=(s:string,...p:SQLInputValue[])=>db.prepare(s).all(...p) as Row[];
 const tx=<T>(work:()=>T):T=>{db.exec('BEGIN IMMEDIATE');try{const result=work();db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}};
 const principal=(a:Actor)=>check(a.role==='principal','Principal approval is required.',403);
 const ev=(a:Actor,type:string,entity:string,payload:Row={},workflow=entity)=>{
  const key=uuid();
  run('INSERT INTO ops_events(id,school,actor,type,entity,workflow,payload,created) VALUES (?,?,?,?,?,?,?,?)',key,a.school,a.id,type,entity,workflow,JSON.stringify(payload),now());
  return key;
 };
 const timezone=(s:string)=>{try{const tz=json(get('SELECT settings FROM hub_profile WHERE school=?',s)?.settings??'{}').timezone;if(tz){new Intl.DateTimeFormat('en',{timeZone:tz});return tz;}}catch{}return 'Asia/Kolkata';};
 const today=(s:string)=>new Intl.DateTimeFormat('en-CA',{timeZone:timezone(s),year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const teacher=(school:string,id:string)=>get('SELECT * FROM hub_teachers WHERE school=? AND identifier=? AND archived=0',school,id);
 function self(a:Actor){
  check(a.role==='teacher','Teacher access required.',403);
  const matches=all('SELECT * FROM hub_teachers WHERE school=? AND member=? AND archived=0',a.school,a.id);
  check(matches.length===1,'Ask the principal to link your staff account to one imported teacher record.',409);return matches[0];
 }
 const student=(s:string,id:string)=>get('SELECT identifier,name,class,section FROM hub_students WHERE school=? AND identifier=? AND archived=0',s,id);
 const recurring=(s:string)=>all('SELECT * FROM hub_timetable WHERE school=? AND archived=0 ORDER BY start,identifier',s);
 const timetable=(s:string,date:string)=>{
  const day=weekdays[new Date(date+'T12:00:00Z').getUTCDay()];
  const overrides=new Map(all('SELECT * FROM ops_overrides WHERE school=? AND date=?',s,date).map(r=>[r.period,json(r.updated)]));
  return recurring(s).filter(p=>p.day===day).map(p=>({...p,...overrides.get(p.identifier),override:overrides.has(p.identifier)})).filter(p=>!p.cancelled);
 };
 const slots=(s:string,teacherId:string)=>recurring(s).filter(row=>row.teacher===teacherId);
 const permitted=(a:Actor,t:Row,p:Row)=>get('SELECT 1 FROM hub_timetable WHERE school=? AND teacher=? AND class=? AND section=? AND subject=? AND archived=0',a.school,t.identifier,p.class,p.section,p.subject);
 const matchesClass=(a:Row,b:Row)=>a.class===b.class&&a.section===b.section;
 const roster=(s:string,p:Row)=>all('SELECT identifier,name,class,section FROM hub_students WHERE school=? AND class=? AND section=? AND archived=0 ORDER BY name LIMIT 500',s,p.class,p.section);
 const isUnavailable=(s:string,t:string,d:string)=>Boolean(get("SELECT 1 FROM ops_leave WHERE school=? AND teacher=? AND status IN ('approved','completed') AND start<=? AND end>=?",s,t,d,d));
 const notices=(s:string,m:string|null,t:string|null,kind:string,entity:string,message:string)=>{
  const key=uuid();const result=run('INSERT OR IGNORE INTO ops_inbox(id,school,member,student,kind,entity,body,created) VALUES (?,?,?,?,?,?,?,?)',key,s,m,t,kind,entity,message,now());
  if(result.changes)ev({id:'system',school:s,role:'system'},'NOTIFICATION_ENQUEUED',key,{kind,related:entity},entity);
 };
 const principals=(s:string)=>all("SELECT id FROM staff_members WHERE school=? AND role='principal' AND status='active'",s);
 const principalNotice=(s:string,kind:string,id:string,msg:string)=>{for(const p of principals(s))notices(s,p.id,null,kind,id,msg);};
 const inbox=(s:string,member:string|null,t:string|null)=>all('SELECT id,kind,entity,body,created,seen FROM ops_inbox WHERE school=? AND member IS ? AND student IS ? ORDER BY created DESC LIMIT 100',s,member,t);
 const leaveFor=(s:string,key:string)=>get('SELECT * FROM ops_leave WHERE school=? AND id=?',s,key);
 const proposalFor=(s:string,key:string)=>get('SELECT * FROM ops_proposals WHERE school=? AND id=?',s,key);
 const linked=(s:string,t:Row)=>t.member&&get("SELECT 1 FROM staff_members WHERE school=? AND id=? AND role='teacher' AND status='active'",s,t.member);
 function effectiveSlot(s:string,date:string,key:string){
  return timetable(s,date).find(p=>p.identifier===key);
 }
 function proposeFields(base:Row,patch:Row={}){
  const next={...base};
  const allowed=['subject','room','start','end','cancelled','lesson','mode'];
  check(Object.keys(patch).every(key=>allowed.includes(key)),'Unsupported timetable change.');
  if(patch.subject!==undefined)next.subject=clean(patch.subject,100);
  if(patch.room!==undefined)next.room=clean(patch.room,140);
  if(patch.lesson!==undefined)next.lesson=clean(patch.lesson,2000);
  if(patch.mode!==undefined){check(['normal','supervised-study','rescheduled'].includes(patch.mode),'Unsupported period mode.');next.mode=patch.mode;}
  if(patch.cancelled!==undefined){check(typeof patch.cancelled==='boolean','Cancellation must be a boolean.');next.cancelled=patch.cancelled;}
  next.start=patch.start??base.start;next.end=patch.end??base.end;
  check(validTime(next.start)&&validTime(next.end)&&next.start<next.end&&next.subject,'Invalid timetable times or subject.');
  return next;
 }
 const max=config.maxPeriods??8;
 function eligibility(s:string,t:string,period:Row,date:string,exclude?:string){
  const record=teacher(s,t);
  if(!record||!linked(s,record))return 'Teacher account is unavailable.';
  const qualifications=String(record.subject??'').split(/[,;|]/).map(x=>x.trim().toLowerCase());
  if(!qualifications.includes(period.subject.toLowerCase()))return 'No matching recorded subject qualification.';
  if(isUnavailable(s,t,date))return 'Teacher has approved leave on this date.';
  const others=timetable(s,date).filter(p=>p.identifier!==period.identifier);
  const held=all("SELECT r.period,r.teacher,p.changes FROM ops_reservations r JOIN ops_proposals p ON r.proposal=p.id WHERE r.school=? AND r.date=? AND r.status='reserved' AND r.proposal<>?",s,date,exclude??'').map(r=>({...effectiveSlot(s,date,r.period),...json(r.changes),teacher:r.teacher}));
  const overlaps=(p:Row)=>p.start<period.end&&p.end>period.start;
  if([...others,...held].some(p=>overlaps(p)&&(p.teacher===t||matchesClass(p,period)||(period.room&&p.room===period.room))))return 'Teacher, classroom, or class already has an overlapping period.';
  if([...others,...held].filter(p=>p.teacher===t).length>=max)return 'Maximum daily workload would be exceeded.';
  return '';
 }
 function sourceFile(a:Actor,input:Row){
  if(!input||!input.name&&!input.staffAttachment)return null;
  let content:Buffer|null=null, name:string,mime:string,attachment:string|null=null;
  if(input.staffAttachment){
   const source=access.attachment(a,String(input.staffAttachment));check(source,'Conversation attachment unavailable.',404);
   attachment=source.id;name=source.name;mime=source.mime;
  }else{
   name=clean(input.name,160).replace(/[\\/\x00-\x1f]/g,'_');
   const ext=name.toLowerCase().split('.').at(-1);
   const types:Record<string,string>={pdf:'application/pdf',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',doc:'application/msword',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',txt:'text/plain',tiff:'image/tiff',tif:'image/tiff'};
   mime=types[ext??''];
   const encoded=typeof input.data==='string'?input.data:'';
   check(mime&&/^[A-Za-z0-9+/]+={0,2}$/.test(encoded),'Choose a supported letter or lesson document.');
   content=Buffer.from(encoded,'base64');check(content.length>0&&content.length<=5*1024*1024,'Attachments are limited to 5 MB.');
   if(ext==='pdf')check(content.subarray(0,5).toString()==='%PDF-','Invalid PDF.');
   if(ext==='docx')check(content.subarray(0,2).toString()==='PK','Invalid Word document.');
   if(ext==='doc')check(content.subarray(0,4).equals(Buffer.from([208,207,17,224])),'Invalid Word document.');
   if(ext==='png')check(content.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),'Invalid PNG.');
   if(ext==='jpg'||ext==='jpeg')check(content[0]===255&&content[1]===216,'Invalid JPEG.');
   if(ext==='tif'||ext==='tiff')check(['49492a00','4d4d002a'].includes(content.subarray(0,4).toString('hex')),'Invalid TIFF.');
  }
  const key=uuid();run('INSERT INTO ops_files VALUES (?,?,?,?,?,?,?,?)',key,a.school,a.id,name,mime,content,attachment,now());
  ev(a,'DOCUMENT_UPLOADED',key,{type:mime});return key;
 }

 function leaveAction(a:Actor,input:Row){
  if(input.action==='submit'){
   const t=self(a),note=clean(input.note,4000),start=input.start||null,end=input.end||null;
   check(start===null&&end===null||validDate(start)&&validDate(end)&&start<=end,'Enter a valid date range or leave both dates blank.');
   check(note||input.attachment?.name||input.attachment?.staffAttachment,'Include a written request or an original letter.');
   const key=uuid(),file=sourceFile(a,input.attachment??{});
   const status=start&&end?'awaiting-approval':file?'awaiting-extraction':'requires-clarification';
   run('INSERT INTO ops_leave(id,school,teacher,member,note,file,start,end,status,created) VALUES (?,?,?,?,?,?,?,?,?,?)',key,a.school,t.identifier,a.id,note,file,start,end,status,now());
   ev(a,'LEAVE_LETTER_SUBMITTED',key,{teacher:t.identifier,file,start,end,status});
   principalNotice(a.school,'leave-review',key,'A teacher submitted a leave request.');return {id:key};
  }
  const item=leaveFor(a.school,String(input.id));check(item,'Leave request unavailable.',404);
  const pending=['awaiting-approval','awaiting-extraction','requires-clarification'].includes(item.status);
  if(input.action==='withdraw'||input.action==='clarify'){
   check(pending&&item.member===a.id,'This teacher cannot update the request.',403);
   if(input.action==='withdraw'){
    run("UPDATE ops_leave SET status='withdrawn' WHERE id=?",item.id);ev(a,'LEAVE_WITHDRAWN',item.id);return {ok:true};
   }
   check(validDate(input.start)&&validDate(input.end)&&input.start<=input.end,'Enter an ordered date range.');
   run("UPDATE ops_leave SET start=?,end=?,status='awaiting-approval' WHERE id=?",input.start,input.end,item.id);
   ev(a,'LEAVE_CLARIFICATION_SUBMITTED',item.id,{start:input.start,end:input.end});return {ok:true};
  }
  principal(a);check(pending,'Leave has already been decided.',409);
  const statuses:Record<string,string>={approve:'approved',reject:'rejected','request-clarification':'requires-clarification'};
  const status=statuses[input.action];check(status,'Invalid leave action.');
  const start=input.start||item.start,end=input.end||item.end,reason=clean(input.reason,800);
  if(status==='approved'){
   check(validDate(start)&&validDate(end)&&start<=end&&end>=today(a.school),'Set valid dates for the approved leave.');
   const duration=(Date.parse(end)-Date.parse(start))/86400000;
   check(duration<=93,'Leave requests are limited to 94 days.');
  }
  run('UPDATE ops_leave SET status=?,start=?,end=?,reason=?,reviewed=?,reviewer=? WHERE id=?',status,validDate(start)?start:null,validDate(end)?end:null,reason,now(),a.id,item.id);
  const key=ev(a,status==='approved'?'LEAVE_APPROVED':status==='rejected'?'LEAVE_REJECTED':'LEAVE_CLARIFICATION_REQUESTED',item.id,{start,end,teacher:item.teacher});
  notices(a.school,item.member,null,'leave-'+status,item.id,'Your leave request is '+status.replaceAll('-',' ')+'.');
  if(status==='approved'){
   ev(a,'TEACHER_AVAILABILITY_UPDATED',item.id,{teacher:item.teacher,start,end,event:key});
   if(start<=today(a.school))ev(a,'TEACHER_UNAVAILABLE',item.id,{teacher:item.teacher,start,end});
   const periods=slots(a.school,item.teacher);
   for(let day=start;day<=end;){
    const target=new Date(day+'T12:00:00Z');
    const affected=periods.filter(p=>p.day===weekdays[target.getUTCDay()]);
    if(affected.length)ev(a,'SUBSTITUTION_REQUIRED',item.id,{date:day,periods:affected.map(p=>p.identifier),teacher:item.teacher},item.id);
    target.setUTCDate(target.getUTCDate()+1);day=target.toISOString().slice(0,10);
   }
  }
  return {ok:true};
 }
 function proposal(a:Actor,input:Row,external:boolean){
  if(!external)principal(a);
  const period=clean(input.period),date=input.date, item=leaveFor(a.school,clean(input.leave));
  check(item?.status==='approved'&&validDate(date)&&date>=today(a.school)&&date>=item.start&&date<=item.end,'A current approved leave date is required.');
  const replay=external?proposalFor(a.school,clean(input.id,128)):undefined;
  if(replay){
   const requested=Array.isArray(input.candidates)?input.candidates.map((c:Row)=>[c.teacher,Number(c.rank),Number(input.strategy==='ranked'?(c.wave??c.rank):input.strategy==='sequential'?c.rank:1)]).sort((a,b)=>Number(a[1])-Number(b[1])):[];
   const stored=json(replay.candidates).map((c:Row)=>[c.teacher,c.rank,c.wave]);
   check(replay.origin==='external-agent'&&replay.workflow===input.workflow&&replay.leave_id===item.id&&replay.period===period&&replay.date===date&&replay.strategy===(input.strategy??'simultaneous')&&Date.parse(replay.deadline)===Date.parse(input.deadline)&&replay.changes===JSON.stringify(input.changes??{})&&JSON.stringify(requested)===JSON.stringify(stored),'Proposal ID is already used for a different request.',409);
   return {id:replay.id,replayed:true};
  }
  const base=effectiveSlot(a.school,date,period);
  check(base&&base.teacher===item.teacher&&!base.override,'The affected period does not match the approved absence.');
  const workflow=clean(input.workflow,128)||item.id;
  const key=clean(input.id,128)||uuid();
  const origin=external?'external-agent':'principal-manual';
  if(external){
   check(clean(input.id,128)&&clean(input.workflow,128)&&input.event,'Proposal requires a unique ID and workflow and triggering event references.');
   check(get('SELECT 1 FROM ops_events WHERE id=? AND school=? AND entity=?',String(input.event),a.school,item.id),'Triggering event does not match this leave.',403);
  }
  const patch=input.changes??{}, revised=proposeFields(base,patch);
  check(get('SELECT 1 FROM hub_subjects WHERE school=? AND subject=?',a.school,revised.subject),'Unknown subject.');
  const strategy=input.strategy??'simultaneous';
  check(['single','sequential','ranked','simultaneous'].includes(strategy),'Unsupported offer strategy.');
  const candidates=Array.isArray(input.candidates)?input.candidates:[];
  check(candidates.length<=12&&(candidates.length||revised.cancelled),'Supply eligible candidates or an explicitly cancelled period.');
  check(strategy!=='single'||candidates.length===1,'Single offers must identify exactly one candidate.');
  const deadline=String(input.deadline??'');check(Number.isFinite(Date.parse(deadline))&&Date.parse(deadline)>Date.now()&&Date.parse(deadline)<=Date.now()+7*86400000,'Deadline must be within the next seven days.');
  const selected=candidates.map((c:Row,i:number)=>{
   const t=teacher(a.school,clean(c.teacher));
   check(t&&t.identifier!==item.teacher,'Candidate does not match a different imported teacher.');
   const error=eligibility(a.school,t.identifier,revised,date);
   check(!error,error,409);
   const rank=external?Number(c.rank):i+1;
   const wave=strategy==='ranked'?Number(c.wave??rank):strategy==='sequential'?rank:1;
   check(Number.isInteger(rank)&&rank>0&&Number.isInteger(wave)&&wave>0,'Supply a positive candidate rank and wave.');
   return {teacher:t.identifier,member:t.member,rank,wave,reason:clean(c.reason,800),evidence:clean(c.evidence,1000)};
  }).sort((a,b)=>a.rank-b.rank);
  check(new Set(selected.map(c=>c.teacher)).size===selected.length,'Teachers must be distinct.');
  check(new Set(selected.map(c=>c.rank)).size===selected.length,'Candidate rankings must be distinct.');
  if(input.recipients!==undefined){
   check(Array.isArray(input.recipients)&&input.recipients.length===selected.length&&new Set(input.recipients).size===selected.length&&input.recipients.every((recipient:string)=>selected.some(c=>c.member===recipient)),'Offer recipients must exactly match authorized candidates.');
  }
  const old=proposalFor(a.school,key);
  if(old){
   check(old.workflow===workflow&&old.leave_id===item.id&&old.period===period&&old.date===date&&old.origin===origin&&old.strategy===strategy&&old.deadline===new Date(deadline).toISOString()&&old.candidates===JSON.stringify(selected)&&old.changes===JSON.stringify(patch),'Proposal ID is already used for a different request.',409);
   return {id:key,replayed:true};
  }
  check(!get('SELECT 1 FROM ops_proposals WHERE id=?',key),'Proposal ID already in use.',409);
  run('INSERT INTO ops_proposals VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',key,a.school,workflow,item.id,period,date,strategy,JSON.stringify(selected),JSON.stringify(patch),new Date(deadline).toISOString(),'pending',origin,now());
  ev(a,'SUBSTITUTION_PROPOSAL_RECEIVED',key,{period,date,origin,trigger:input.event??null,previousTeacher:item.teacher,candidateCount:selected.length},workflow);
  principalNotice(a.school,'proposal-review',key,'A timetable proposal is ready for approval.');
  return {id:key};
 }
 function sendWave(a:Actor,p:Row){
  const eligible=all("SELECT * FROM ops_offers WHERE proposal=? AND status='queued' ORDER BY rank",p.id);
  const first=eligible[0];
  if(!first||Date.parse(p.deadline)<=Date.now()){
   run("UPDATE ops_offers SET status='expired',responded=? WHERE proposal=? AND status='queued'",now(),p.id);
   run("UPDATE ops_proposals SET status='unresolved' WHERE id=?",p.id);
   ev(a,'REPLANNING_REQUIRED',p.id,{period:p.period,date:p.date},p.workflow);
   principalNotice(a.school,'substitution-unresolved',p.id,'No offer was accepted. This period still needs coverage.');return;
  }
  for(const row of eligible.filter(row=>row.rank===first.rank)){
   run("UPDATE ops_offers SET status='active' WHERE id=?",row.id);
   notices(a.school,row.member,null,'substitution-offer',row.id,'A substitution request needs your response.');
   ev(a,'SUBSTITUTION_OFFER_ISSUED',row.id,{proposal:p.id,period:p.period,date:p.date,recipient:row.member},p.workflow);
  }
 }
 function decideProposal(a:Actor,input:Row){
  principal(a);const p=proposalFor(a.school,clean(input.id));check(p,'Proposal unavailable.',404);
  if(input.action==='reject'||input.action==='withdraw'){
   check(['pending','offering','reserved'].includes(p.status),'Proposal is already resolved.',409);
   const offers=all("SELECT * FROM ops_offers WHERE proposal=? AND status IN ('active','accepted')",p.id);
   run("UPDATE ops_offers SET status='closed',responded=? WHERE proposal=? AND status IN ('active','accepted','queued')",now(),p.id);
   run("DELETE FROM ops_reservations WHERE proposal=? AND status='reserved'",p.id);
   run("UPDATE ops_proposals SET status='withdrawn' WHERE id=?",p.id);
   for(const offer of offers)notices(a.school,offer.member,null,'substitution-closed',offer.id,'The principal withdrew this substitution request.');
   ev(a,'SUBSTITUTION_WITHDRAWN',p.id,{},p.workflow);return {ok:true};
  }
  if(input.action==='finalize')return finalize(a,p);
  check(input.action==='approve'&&p.status==='pending','Proposal cannot be approved in its current state.',409);
  check(Date.parse(p.deadline)>Date.now(),'Proposal deadline expired.',409);
  const base=effectiveSlot(a.school,p.date,p.period), leave=leaveFor(a.school,p.leave_id);
  check(base&&!base.override&&leave?.status==='approved'&&base.teacher===leave.teacher,'The source timetable or leave has changed.',409);
  check(!get("SELECT 1 FROM ops_proposals WHERE school=? AND period=? AND date=? AND id<>? AND status IN ('offering','reserved','finalized')",a.school,p.period,p.date,p.id),'Another proposal is already active for this period.',409);
  const revised=proposeFields(base,json(p.changes));
  const candidates=json(p.candidates);
  for(const t of candidates){const error=eligibility(a.school,t.teacher,revised,p.date);check(!error,error,409);}
  if(!candidates.length&&revised.cancelled)return finalize(a,p);
  for(const t of candidates)run("INSERT INTO ops_offers VALUES (?,?,?,?,?,'queued',?,NULL)",uuid(),p.id,t.member,t.teacher,t.wave,t.reason);
  run("UPDATE ops_proposals SET status='offering' WHERE id=?",p.id);
  sendWave(a,p);return {ok:true};
 }
 function response(a:Actor,input:Row){
  const offer=get('SELECT o.*,p.school,p.period,p.date,p.deadline,p.workflow,p.status proposal_status FROM ops_offers o JOIN ops_proposals p ON p.id=o.proposal WHERE o.id=? AND o.member=? AND p.school=?',clean(input.id),a.id,a.school);
  check(offer&&a.role==='teacher','Offer unavailable.',404);
  if(offer.status==='accepted'&&input.action==='accept')return {ok:true,replayed:true};
  check(offer.status==='active'&&offer.proposal_status==='offering'&&Date.parse(offer.deadline)>Date.now(),'This offer is no longer active.',409);
  const p=proposalFor(a.school,offer.proposal)!;
  if(input.action==='decline'){
   run("UPDATE ops_offers SET status='declined',reason=?,responded=? WHERE id=?",clean(input.reason,600),now(),offer.id);
   ev(a,'SUBSTITUTION_DECLINED',offer.id,{proposal:p.id},p.workflow);
   if(!get("SELECT 1 FROM ops_offers WHERE proposal=? AND status='active'",p.id))sendWave(a,p);
   return {ok:true};
  }
  check(input.action==='accept','Choose accept or decline.');
  const base=effectiveSlot(a.school,p.date,p.period);
  check(base&&!base.override,'Period is unavailable.',409);
  const problem=eligibility(a.school,offer.teacher,proposeFields(base,json(p.changes)),p.date,p.id);
  check(!problem,problem,409);
  const inserted=run("INSERT OR IGNORE INTO ops_reservations VALUES (?,?,?,?,?,?,'reserved')",a.school,p.period,p.date,p.id,offer.id,offer.teacher);
  check(inserted.changes===1,'Another teacher already reserved this period.',409);
  const competing=all("SELECT * FROM ops_offers WHERE proposal=? AND id<>? AND status='active'",p.id,offer.id);
  run("UPDATE ops_offers SET status=CASE WHEN id=? THEN 'accepted' ELSE 'closed' END,responded=? WHERE proposal=? AND status IN ('active','queued')",offer.id,now(),p.id);
  run("UPDATE ops_proposals SET status='reserved' WHERE id=?",p.id);
  for(const row of competing)notices(a.school,row.member,null,'substitution-closed',row.id,'Another teacher accepted this request.');
  ev(a,'SUBSTITUTION_ACCEPTED',offer.id,{proposal:p.id,period:p.period,date:p.date},p.workflow);
  principalNotice(a.school,'substitution-reserved',p.id,'A teacher accepted. Confirm the timetable update.');return {ok:true};
 }
 function finalize(a:Actor,p:Row){
  if(p.status==='finalized')return {ok:true,replayed:true};
  const base=effectiveSlot(a.school,p.date,p.period), absence=leaveFor(a.school,p.leave_id);
  check(base&&!base.override&&absence?.status==='approved'&&base.teacher===absence.teacher,'Current timetable or approved leave changed.',409);
  const patch=proposeFields(base,json(p.changes));
  const reservation=get("SELECT * FROM ops_reservations WHERE proposal=? AND status='reserved'",p.id);
  check(p.status==='reserved'&&reservation||p.status==='pending'&&patch.cancelled,'An accepted reservation is required.',409);
  if(!patch.cancelled){
   const reason=eligibility(a.school,reservation!.teacher,patch,p.date,p.id);check(!reason,reason,409);
   patch.teacher=reservation!.teacher;
  }
  const updated={teacher:patch.teacher,subject:patch.subject,room:patch.room,start:patch.start,end:patch.end,lesson:patch.lesson,mode:patch.mode,cancelled:Boolean(patch.cancelled)};
  run('INSERT INTO ops_overrides VALUES (?,?,?,?,?,?,?,?)',a.school,p.period,p.date,JSON.stringify(base),JSON.stringify(updated),p.id,a.id,now());
  run('INSERT INTO ops_override_history VALUES (?,?,?,?,?,?)',uuid(),a.school,p.period,p.date,JSON.stringify({original:base,updated,proposal:p.id,approvedBy:a.id}),now());
  run("UPDATE ops_proposals SET status='finalized' WHERE id=?",p.id);
  if(reservation)run("UPDATE ops_reservations SET status='confirmed' WHERE proposal=?",p.id);
  const substitute=teacher(a.school,patch.teacher),original=teacher(a.school,base.teacher);
  for(const member of new Set([substitute?.member,original?.member].filter(Boolean)))notices(a.school,member,null,'schedule-update',p.id,'Confirmed timetable update for '+p.date+'.');
  for(const pupil of roster(a.school,base))notices(a.school,null,pupil.identifier,'schedule-update',p.id,patch.cancelled?p.date+' '+base.subject+' period is cancelled.':p.date+' '+patch.subject+' at '+patch.start+' with '+(substitute?.name??'assigned teacher')+(patch.room?' in '+patch.room:'')+'.');
  ev(a,'SUBSTITUTION_ASSIGNMENT_FINALIZED',p.id,{period:p.period,date:p.date,cancelled:patch.cancelled},p.workflow);
  ev(a,'TIMETABLE_UPDATED',p.id,{period:p.period,date:p.date},p.workflow);return {ok:true};
 }

 function assignment(a:Actor,input:Row){
  const t=self(a);
  const old=input.id?get('SELECT * FROM ops_assignments WHERE school=? AND id=? AND teacher=?',a.school,clean(input.id),t.identifier):null;
  if(input.id)check(old&&permitted(a,t,old),'Assignment unavailable for your current teaching scope.',404);
  if(input.action==='grade'){
   check(old?.status==='published','Assignment is not open for grading.');
   const pupil=clean(input.student), score=Number(input.score);
   check(input.score!==''&&Number.isFinite(score)&&score>=0&&score<=old.maximum,'Marks exceed assignment range.');
   check(run('UPDATE ops_submissions SET score=?,feedback=? WHERE assignment=? AND student=?',score,clean(input.feedback,2000),old.id,pupil).changes,'Submission unavailable.',404);
   ev(a,'ASSIGNMENT_GRADED',old.id,{student:pupil});return {ok:true};
  }
  if(input.action==='cancel'){
   check(old&&old.status!=='cancelled','Assignment unavailable.');
   run('INSERT INTO ops_assignment_history(assignment,actor,version,at) VALUES (?,?,?,?)',old.id,a.id,JSON.stringify({...old,status:'cancelled'}),now());
   run("UPDATE ops_assignments SET status='cancelled',updated=? WHERE id=?",now(),old.id);
   for(const pupil of all('SELECT student FROM ops_assignment_recipients WHERE assignment=?',old.id))notices(a.school,null,pupil.student,'assignment-cancelled',old.id,old.title+' was cancelled.');
   ev(a,'ASSIGNMENT_CANCELLED',old.id);return {ok:true};
  }
  check(['draft','publish'].includes(input.action)&&old?.status!=='cancelled','Invalid assignment action.');
  const slot=slots(a.school,t.identifier).find(p=>p.identifier===input.period);
  check(slot&&(!old||matchesClass(slot,old)&&slot.subject===old.subject),'Choose an assigned class and subject.',403);
  const title=clean(input.title,150),instructions=clean(input.instructions,5000),due=clean(input.due,40),maximum=Number(input.maximum);
  check(title&&instructions&&Number.isFinite(Date.parse(due))&&Number.isFinite(maximum)&&maximum>0&&maximum<=1000,'Complete the assignment details.');
  const id=old?.id??uuid(),file=(input.attachment?.name?sourceFile(a,input.attachment):null)??old?.attachment??null;
  const status=input.action==='publish'||old?.status==='published'?'published':'draft';
  if(old){
   check(!get('SELECT 1 FROM ops_submissions WHERE assignment=? AND score>?',id,maximum),'Existing grades exceed the new maximum.',409);
   run('UPDATE ops_assignments SET title=?,instructions=?,due=?,maximum=?,attachment=?,status=?,updated=? WHERE id=?',title,instructions,new Date(due).toISOString(),maximum,file,status,now(),id);
  }else run('INSERT INTO ops_assignments VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',id,a.school,t.identifier,slot.class,slot.section,slot.subject,title,instructions,new Date(due).toISOString(),maximum,file,status,now());
  run('INSERT INTO ops_assignment_history(assignment,actor,version,at) VALUES (?,?,?,?)',id,a.id,JSON.stringify({old,title,instructions,due,maximum,file,status}),now());
  if(status==='published'&&old?.status!=='published'){
   for(const pupil of roster(a.school,slot)){run('INSERT OR IGNORE INTO ops_assignment_recipients VALUES (?,?)',id,pupil.identifier);notices(a.school,null,pupil.identifier,'assignment-published',id,title+' is available.');}
   ev(a,'ASSIGNMENT_PUBLISHED',id,{class:slot.class,section:slot.section,subject:slot.subject});
  }else ev(a,old?'ASSIGNMENT_UPDATED':'ASSIGNMENT_CREATED',id);
  return {id};
 }
 function instruction(a:Actor,input:Row){
  const t=self(a),date=input.date;
  check(validDate(date)&&date<=today(a.school),'Choose a valid school date.');
  const p=effectiveSlot(a.school,date,clean(input.period));check(p?.teacher===t.identifier,'This period is outside your effective timetable.',403);
  const pupil=input.student?student(a.school,clean(input.student)):null;
  if(input.student)check(pupil&&matchesClass(pupil,p),'Student is outside this class.',403);
  if(input.action==='attendance'){
   check(pupil&&['present','absent','late','excused'].includes(input.status),'Enter a student and attendance status.');
   const old=get('SELECT * FROM ops_register WHERE school=? AND student=? AND period=? AND date=?',a.school,pupil.identifier,p.identifier,date);
   const reason=clean(input.note,500);if(old&&old.status===input.status)return {ok:true,replayed:true};
   check(!old||reason,'A correction reason is required.');
   run('INSERT INTO ops_register VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(school,student,period,date) DO UPDATE SET status=excluded.status,recorder=excluded.recorder,reason=excluded.reason,updated=excluded.updated',a.school,pupil.identifier,p.identifier,date,input.status,a.id,reason||null,now());
   ev(a,old?'ATTENDANCE_CORRECTED':'ATTENDANCE_RECORDED',p.identifier,{student:pupil.identifier,date,prior:old?.status??null,status:input.status,reason});return {ok:true};
  }
  const note=clean(input.note,2000);check(note&&['lesson-complete','missed-lesson','syllabus-progress','observation'].includes(input.action),'Enter a valid academic update.');
  check(input.action!=='observation'||pupil,'Select a student for this observation.');
  const id=uuid();run('INSERT INTO ops_progress VALUES (?,?,?,?,?,?,?,?,?)',id,a.school,p.identifier,t.identifier,pupil?.identifier??null,date,input.action,note,now());
  ev(a,'ACADEMIC_PROGRESS_UPDATED',id,{period:p.identifier,date,kind:input.action});return {ok:true};
 }
 function staffView(a:Actor,date:string){
  const lead=a.role==='principal';
  const t=lead?null:all('SELECT * FROM hub_teachers WHERE school=? AND member=? AND archived=0',a.school,a.id);
  const current=t?.length===1?t[0]:null;
  const weekly=current?slots(a.school,current.identifier):[];
  const assigned=new Map(weekly.map(s=>[s.class+'\x1f'+s.section+'\x1f'+s.subject,{class:s.class,section:s.section,subject:s.subject}]));
  const subjectSet=new Set(weekly.map(s=>s.subject));
  const pupils=current?[...new Map(weekly.flatMap(p=>roster(a.school,p)).map(p=>[p.identifier,p])).values()]:[];
  const pupilSet=new Set(pupils.map(p=>p.identifier));
  const canonicalAttendance=current?all('SELECT student,date,period,status FROM hub_attendance WHERE school=? AND archived=0 ORDER BY date DESC LIMIT 3000',a.school).filter(r=>pupilSet.has(r.student)):[];
  const approvedMarks=current?all('SELECT student,subject,assessment,score,total FROM hub_marks WHERE school=? AND archived=0 LIMIT 3000',a.school).filter(m=>pupils.some(p=>p.identifier===m.student&&weekly.some(slot=>matchesClass(slot,p)&&slot.subject===m.subject))):[];
  const isMine=(p:Row)=>current?.identifier===p.teacher;
  const overrides=all('SELECT * FROM ops_overrides WHERE school=? AND date>=? ORDER BY date LIMIT 150',a.school,lead?'0000-01-01':new Date(Date.parse(today(a.school))-30*86400000).toISOString().slice(0,10)).map(r=>({...r,original:json(r.original),updated:json(r.updated)})).filter(r=>lead||isMine(r.original)||isMine(r.updated));
  const requests=all('SELECT l.*,t.name teacher_name FROM ops_leave l JOIN hub_teachers t ON t.identifier=l.teacher AND t.school=l.school WHERE l.school=? AND (?=1 OR l.member=?) ORDER BY l.created DESC LIMIT 100',a.school,lead?1:0,a.id);
  const proposals=lead?all('SELECT * FROM ops_proposals WHERE school=? ORDER BY created DESC LIMIT 100',a.school).map(p=>({...p,candidates:json(p.candidates),changes:json(p.changes),offers:all('SELECT id,teacher,status,rank,responded FROM ops_offers WHERE proposal=? ORDER BY rank',p.id)})):[];
  const offers=lead?[]:all('SELECT o.id,o.proposal,o.status,o.reason,o.responded,p.date,p.period,p.deadline,p.changes FROM ops_offers o JOIN ops_proposals p ON p.id=o.proposal WHERE p.school=? AND o.member=? AND o.status<>? ORDER BY p.created DESC LIMIT 120',a.school,a.id,'queued').map(o=>{
   const base=recurring(a.school).find(row=>row.identifier===o.period);
   return {...o,slot:base?proposeFields(base,json(o.changes)):null};
  });
  const assignments=current?all('SELECT * FROM ops_assignments WHERE school=? AND teacher=? ORDER BY updated DESC LIMIT 100',a.school,current.identifier).filter(p=>permitted(a,current,p)).map(p=>({...p,recipients:all('SELECT r.student,s.body,s.score,s.feedback,s.submitted FROM ops_assignment_recipients r LEFT JOIN ops_submissions s ON s.assignment=r.assignment AND s.student=r.student WHERE r.assignment=?',p.id)})):[];
  const heartbeat=get('SELECT last_seen FROM ops_agent_health WHERE school=?',a.school)?.last_seen;
  return {role:a.role,date,today:today(a.school),timezone:timezone(a.school),teacher:current&&{identifier:current.identifier,name:current.name,department:current.department,subject:current.subject,qualification:current.qualification},weekly,classes:[...assigned.values()],students:pupils,
   timetable:timetable(a.school,date).filter(p=>lead||isMine(p)),regular:lead?recurring(a.school):weekly,overrides,requests,proposals,offers,assignments,notices:inbox(a.school,a.id,null),
   progress:current?all('SELECT * FROM ops_progress WHERE school=? AND teacher=? ORDER BY created DESC LIMIT 200',a.school,current.identifier):[],
   registers:current?all('SELECT student,period,date,status,reason FROM ops_register WHERE school=? AND recorder=? ORDER BY date DESC LIMIT 300',a.school,a.id):[],
   canonicalAttendance,marks:approvedMarks,
   academics:current?all('SELECT title,subject,kind,date,notes FROM hub_academics WHERE school=? AND archived=0 ORDER BY date LIMIT 200',a.school).filter(r=>subjectSet.has(r.subject)):[],
   members:lead?all("SELECT id,name FROM staff_members WHERE school=? AND role='teacher' AND status='active' ORDER BY name",a.school):[],
   teachers:lead?all('SELECT identifier,name,member,subject FROM hub_teachers WHERE school=? AND archived=0 ORDER BY name',a.school):[],
   schoolId:lead?a.school:undefined,agent:lead?{configured:config.school===a.school&&Boolean(config.token),lastSeen:heartbeat??null,connected:!!heartbeat&&Date.now()-Date.parse(heartbeat)<120000,
    pending:get('SELECT COUNT(*) count FROM ops_events WHERE school=? AND acked IS NULL',a.school)?.count,
    failures:all("SELECT entity,payload,created FROM ops_events WHERE school=? AND type IN ('EXECUTION_FAILED','REPLANNING_REQUIRED','TIMETABLE_CONFLICT_DETECTED') ORDER BY seq DESC LIMIT 20",a.school)}:undefined};
 }
 function tick(){
  return tx(()=>{
   const clock=now();
   for(const p of all("SELECT * FROM ops_proposals WHERE status IN ('pending','offering') AND deadline<=? LIMIT 50",clock)){
    const a={id:'system',school:p.school,role:'system'};
    const expired=all("SELECT id,member FROM ops_offers WHERE proposal=? AND status='active'",p.id);
    run("UPDATE ops_offers SET status='expired',responded=? WHERE proposal=? AND status IN ('active','queued')",clock,p.id);
    run("UPDATE ops_proposals SET status='unresolved' WHERE id=?",p.id);
    for(const row of expired){ev(a,'SUBSTITUTION_EXPIRED',row.id,{proposal:p.id},p.workflow);notices(p.school,row.member,null,'substitution-expired',row.id,'The substitution request expired.');}
    ev(a,'REPLANNING_REQUIRED',p.id,{period:p.period,date:p.date},p.workflow);principalNotice(p.school,'substitution-unresolved',p.id,'A timetable period still needs coverage.');
   }
   for(const row of all("SELECT * FROM ops_leave WHERE status='approved' AND NOT EXISTS(SELECT 1 FROM ops_events e WHERE e.school=ops_leave.school AND e.entity=ops_leave.id AND e.type='TEACHER_UNAVAILABLE')")){
    const day=today(row.school);
    if(row.start<=day&&row.end>=day)ev({id:'system',school:row.school,role:'system'},'TEACHER_UNAVAILABLE',row.id,{teacher:row.teacher,start:row.start,end:row.end});
   }
   for(const row of all("SELECT id,school FROM ops_leave WHERE status='approved'")){
    run("UPDATE ops_leave SET status='completed' WHERE id=? AND end<?",row.id,today(row.school));
   }
  });
 }

 function studentActor(req:IncomingMessage){
  const token=req.headers.cookie?.match(/(?:^|; )school_student=([a-f0-9]{48})(?:;|$)/)?.[1];
  return token?get('SELECT * FROM ops_student_sessions WHERE token=? AND expires>?',hash(token),Date.now()):undefined;
 }
 function inviteStudent(a:Actor,input:Row,origin:string){
  principal(a);const target=student(a.school,clean(input.student));check(target,'Student identifier unavailable.',404);
  check(!get('SELECT 1 FROM ops_student_accounts WHERE school=? AND student=? AND password IS NOT NULL',a.school,target.identifier),'This student is already activated.',409);
  const token=createSecret();
  run('INSERT INTO ops_student_accounts(school,student,invite,expires) VALUES (?,?,?,?) ON CONFLICT(school,student) DO UPDATE SET invite=excluded.invite,expires=excluded.expires',a.school,target.identifier,hash(token),Date.now()+86400000);
  ev(a,'STUDENT_ACTIVATION_ISSUED',target.identifier);
  return {link:origin+'/student/#'+token};
 }
 function studentSession(res:ServerResponse,row:Row,origin:string){
  const token=createSecret();run('INSERT INTO ops_student_sessions VALUES (?,?,?,?)',hash(token),row.school,row.student,Date.now()+8*3600000);
  res.setHeader('Set-Cookie','school_student='+token+'; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800'+(origin.startsWith('https:')?'; Secure':''));
 }
 function studentView(a:Row,date:string){
  const pupil=student(a.school,a.student);check(pupil,'Enrollment is unavailable.',403);
  const schedule=timetable(a.school,date).filter(p=>matchesClass(p,pupil)).map(p=>({subject:p.subject,start:p.start,end:p.end,room:p.room,teacher:teacher(a.school,p.teacher)?.name??null}));
  const assignments=all("SELECT a.id,a.title,a.instructions,a.subject,a.due,a.maximum,a.attachment,s.body,s.score,s.feedback FROM ops_assignment_recipients r JOIN ops_assignments a ON r.assignment=a.id LEFT JOIN ops_submissions s ON s.assignment=r.assignment AND s.student=r.student WHERE a.school=? AND r.student=? AND a.class=? AND a.section=? AND a.status='published' ORDER BY a.due",a.school,pupil.identifier,pupil.class,pupil.section);
  return {pupil,date,today:today(a.school),schedule,assignments,notices:inbox(a.school,null,pupil.identifier),school:get('SELECT name FROM staff_schools WHERE id=?',a.school)?.name};
 }
 function readNotice(a:Actor,studentId:string|null,input:Row){
  const updated=run('UPDATE ops_inbox SET seen=? WHERE id=? AND school=? AND member IS ? AND student IS ? AND seen IS NULL',now(),clean(input.id),a.school,studentId?null:a.id,studentId);
  if(updated.changes)ev(a,'NOTIFICATION_ACKNOWLEDGED',clean(input.id));return {ok:true};
 }
 function visibleFile(a:Actor|undefined,studentAccount:Row|undefined,key:string,agent=false){
  const file=get('SELECT * FROM ops_files WHERE id=?',key);
  const school=a?.school??studentAccount?.school;
  check(file&&school===file.school,'File unavailable.',404);
  const leave=get('SELECT * FROM ops_leave WHERE school=? AND file=?',school,file.id);
  const assignment=get('SELECT * FROM ops_assignments WHERE school=? AND attachment=?',school,file.id);
  if(agent)check(leave,'Agents may only retrieve original leave letters.',403);
  else if(studentAccount){
   const pupil=student(school,studentAccount.student);
   check(assignment?.status==='published'&&pupil&&matchesClass(pupil,assignment)&&get('SELECT 1 FROM ops_assignment_recipients WHERE assignment=? AND student=?',assignment.id,pupil.identifier),'File unavailable.',404);
  }else check(a&&(a.role==='principal'||file.owner===a.id),'File unavailable.',404);
  let data=file.body;
  if(file.staff_attachment){
   let signer=a;
   if(agent){const member=get("SELECT id,school,role FROM staff_members WHERE id=? AND school=? AND status='active'",file.owner,file.school);signer=member as Actor|undefined;}
   data=signer?access.attachment(signer,file.staff_attachment)?.body:null;
  }
  check(data,'Original file unavailable.',404);return {...file,data};
 }
 const rates=new Map<string,{time:number;calls:number}>();
 function throttle(key:string){
  const time=Date.now();const old=rates.get(key);
  if(rates.size>1000)for(const [k,v] of rates)if(v.time+60000<time)rates.delete(k);
  if(old&&old.time+60000>time){check(old.calls<18,'Try again in a minute.',429);old.calls++;}
  else rates.set(key,{time,calls:1});
 }
 function download(res:ServerResponse,file:Row,preview=false){
  const inline=preview&&['application/pdf','image/png','image/jpeg','text/plain'].includes(file.mime);
  res.writeHead(200,{'Content-Type':inline?file.mime:'application/octet-stream','Content-Disposition':(inline?'inline':'attachment')+"; filename*=UTF-8''"+encodeURIComponent(file.name).replace(/'/g,'%27'),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"});
  res.end(file.data);
 }
 async function agent(req:IncomingMessage,res:ServerResponse,url:URL,send:(status:number,data:unknown)=>void){
  const configured=config.token,s=config.school;
  const key=req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
  check(configured&&configured.length>=24&&s&&key&&key.length<=512&&timingSafeEqual(Buffer.from(hash(key)),Buffer.from(hash(configured)))&&get('SELECT 1 FROM staff_schools WHERE id=?',s),'Agent credentials invalid or unavailable.',401);
  const a={id:'external-agent',school:s,role:'service'};
  const route=url.pathname.slice('/agent/v1/'.length),date=url.searchParams.get('date')??today(s);
  check(validDate(date),'Invalid school date.');
  run('INSERT INTO ops_agent_health VALUES (?,?) ON CONFLICT(school) DO UPDATE SET last_seen=excluded.last_seen',s,now());
  if(req.method==='GET'){
   if(route==='events'){
    const after=Number(url.searchParams.get('after')??'0');
    check(Number.isSafeInteger(after)&&after>=0,'Invalid event cursor.');
    const rows=all('SELECT * FROM ops_events WHERE school=? AND seq>? AND acked IS NULL ORDER BY seq LIMIT 100',s,after);
    return send(200,{events:rows.map(row=>({...row,payload:json(row.payload),correlationId:row.workflow,workflowId:row.workflow,status:'pending'})),cursor:rows.at(-1)?.seq??after});
   }
   if(route==='leave-letter'){
    const item=leaveFor(s,url.searchParams.get('id')??'');check(item?.file,'Leave letter unavailable.',404);
    return download(res,visibleFile(a,undefined,item.file,true));
   }
   if(route==='leave'){
    const item=leaveFor(s,url.searchParams.get('id')??'');check(item,'Leave request unavailable.',404);
    return send(200,item);
   }
   if(route==='context'){
    const target=url.searchParams.get('teacher');
    const rows=timetable(s,date);
    const assigned=rows.filter(p=>!target||p.teacher===target);
    const policies=json(get('SELECT settings FROM hub_profile WHERE school=?',s)?.settings??'{}').policies;
    const className=url.searchParams.get('class'),section=url.searchParams.get('section');
    const teachers=all('SELECT identifier,name,department,subject,qualification,member FROM hub_teachers WHERE school=? AND archived=0',s).filter(t=>!target||t.identifier===target);
    return send(200,{date,timezone:timezone(s),teachers:teachers.map(t=>{
     const work=rows.filter(p=>p.teacher===t.identifier),unavailable=isUnavailable(s,t.identifier,date);
     const windows=unavailable?[]:rows.filter(p=>!work.some(occupied=>occupied.start<p.end&&occupied.end>p.start)).map(p=>({start:p.start,end:p.end}));
     return {...t,available:!unavailable,workload:work.length,maximum:max,freeWindows:[...new Map(windows.map(w=>[w.start+'-'+w.end,w])).values()]};
    }),timetable:assigned,classTimetable:className&&section?rows.filter(p=>p.class===className&&p.section===section):[],classStudents:className&&section?roster(s,{class:className,section}):[],policies:policies??null,
     approvedLeave:all("SELECT id,teacher,start,end,status FROM ops_leave WHERE school=? AND status='approved' AND start<=? AND end>=?",s,date,date),
     substitutions:all('SELECT * FROM ops_reservations WHERE school=? AND date=?',s,date),
     offers:all('SELECT o.id,o.teacher,o.status,o.rank,p.period,p.deadline FROM ops_offers o JOIN ops_proposals p ON p.id=o.proposal WHERE p.school=? AND p.date=?',s,date)});
   }
   if(route==='outcome'){
    const p=proposalFor(s,url.searchParams.get('id')??'');check(p,'Proposal unavailable.',404);
    return send(200,{proposal:{...p,candidates:json(p.candidates),changes:json(p.changes)},offers:all('SELECT * FROM ops_offers WHERE proposal=?',p.id),reservation:get('SELECT * FROM ops_reservations WHERE proposal=?',p.id),override:get('SELECT * FROM ops_overrides WHERE proposal=?',p.id)});
   }
   throw new OpsError(404,'Unknown agent tool.');
  }
  check(req.method==='POST','Method unavailable.',405);
  const input=await body(req);
  return send(200,tx(()=>{
   if(route==='ack'){
    check(Array.isArray(input.ids)&&input.ids.length<=100,'Supply up to 100 event IDs.');
    for(const id of input.ids)run('UPDATE ops_events SET acked=COALESCE(acked,?) WHERE id=? AND school=?',now(),clean(id),s);
    return {ok:true};
   }
   if(route==='retry-event'){
    const key=clean(input.id);
    const changed=run('UPDATE ops_events SET retries=retries+1 WHERE school=? AND id=? AND acked IS NULL AND retries<10',s,key);
    check(changed.changes,'Event is unavailable or at its retry limit.',409);return {ok:true};
   }
   if(route==='validate'){
    const date=input.date,p=validDate(date)?effectiveSlot(s,date,clean(input.period)):null;
    check(p,'Timetable period unavailable.');
    const changed=proposeFields(p,input.changes??{}),error=eligibility(s,clean(input.teacher),changed,date);
    return {valid:!error,error:error||null,affectedPeriods:1,additionalPeriods:1,movedPeriods:Number(changed.start!==p.start||changed.end!==p.end),changedRooms:Number(changed.room!==p.room)};
   }
   if(route==='proposals')return proposal(a,input,true);
   if(route==='leave-extraction'){
    const item=leaveFor(s,clean(input.id));
    check(item&&['awaiting-extraction','requires-clarification','awaiting-approval'].includes(item.status),'Leave request is unavailable.',404);
    check(validDate(input.start)&&validDate(input.end)&&input.start<=input.end,'Extraction needs valid dates.');
    const extracted=JSON.stringify({start:input.start,end:input.end,summary:clean(input.summary,1500),source:clean(input.source,300)});
    if(item.extracted===extracted)return {ok:true,replayed:true};
    run("UPDATE ops_leave SET extracted=?,status='awaiting-approval' WHERE id=?",extracted,item.id);ev(a,'LEAVE_INFORMATION_EXTRACTED',item.id,{source:clean(input.source,300)});return {ok:true};
   }
   if(route==='request-finalization'||route==='request-offers'){
    const item=proposalFor(s,clean(input.id));check(item,'Proposal unavailable.',404);
    check(route==='request-finalization'?item.status==='reserved':item.status==='pending','Proposal is not ready for this action.',409);
    const type=route==='request-finalization'?'FINALIZATION_REQUESTED':'OFFER_APPROVAL_REQUESTED';
    if(!get('SELECT 1 FROM ops_events WHERE school=? AND entity=? AND type=?',s,item.id,type))ev(a,type,item.id,{},item.workflow);
    principalNotice(s,route,item.id,'The external agent requested principal review.');
    return {status:'awaiting-principal'};
   }
   if(route==='failure'){
    const workflow=clean(input.workflow,120);
    check(workflow&&get('SELECT 1 FROM ops_events WHERE school=? AND workflow=?',s,workflow),'Unknown workflow.',404);
    const entity=clean(input.id,120);check(entity,'Failure requires an idempotency ID.');
    if(!get("SELECT 1 FROM ops_events WHERE type='EXECUTION_FAILED' AND entity=? AND school=?",entity,s))ev(a,'EXECUTION_FAILED',entity,{reason:clean(input.reason,1200)},workflow);
    principalNotice(s,'execution-failed',entity,'The external service reported a workflow failure.');return {ok:true};
   }
   throw new OpsError(404,'Unknown agent tool.');
  }));
 }
 async function handle(req:IncomingMessage,res:ServerResponse,url:URL){
  const send=(status:number,data:unknown)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));};
  try{
   if(url.pathname.startsWith('/agent/v1/'))return await agent(req,res,url,send);
   const origin=access.origin(req);
   if(req.method==='POST')check((!req.headers.origin||req.headers.origin===origin)&&String(req.headers['content-type']).startsWith('application/json'),'Request origin or format is invalid.',403);
   if(url.pathname.startsWith('/student/api/')){
    const route=url.pathname.slice('/student/api/'.length);
    const account=studentActor(req), date=url.searchParams.get('date');
    if(req.method==='GET'){
     check(account,'Sign in as a student.',401);
     if(route==='file')return download(res,visibleFile(undefined,account,url.searchParams.get('id')??''));
     if(route==='workspace')return send(200,studentView(account,validDate(date)?date:today(account.school)));
     throw new OpsError(404,'Unknown student operation.');
    }
    check(req.method==='POST','Method unavailable.',405);
    if(['login','join'].includes(route))throttle('student:'+req.socket.remoteAddress);
    const input=await body(req);
    if(route==='join')return send(200,tx(()=>{
     const code=clean(input.invite,64),p=String(input.password??'');
     check(/^[a-f0-9]{48}$/.test(code)&&p.length>=12&&p.length<=128,'Enter the invitation and a 12-character or longer password.');
     const row=get('SELECT * FROM ops_student_accounts WHERE invite=? AND expires>?',hash(code),Date.now());
     check(row&&student(row.school,row.student),'Invitation expired or invalid.',403);
     run('UPDATE ops_student_accounts SET invite=NULL,expires=NULL,password=? WHERE school=? AND student=?',secretHash(p),row.school,row.student);
     studentSession(res,row,origin);return {ok:true};
    }));
    if(route==='login'){
     const row=get('SELECT sa.* FROM ops_student_accounts sa JOIN staff_schools s ON sa.school=s.id WHERE lower(s.name)=lower(?) AND sa.student=? AND sa.password IS NOT NULL',clean(input.school),clean(input.student));
     check(row&&passwordOK(String(input.password??''),row.password)&&student(row.school,row.student),'Student credentials are invalid.',401);
     studentSession(res,row,origin);return send(200,{ok:true});
    }
    check(account&&student(account.school,account.student),'Sign in as a student.',401);
    const a={school:account.school,id:account.student,role:'student'};
    if(route==='logout'){
     run('DELETE FROM ops_student_sessions WHERE token=?',account.token);
     res.setHeader('Set-Cookie','school_student=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
     return send(200,{ok:true});
    }
    return send(200,tx(()=>{
     if(route==='ack')return readNotice(a,account.student,input);
     if(route==='submit'){
      const assignment=get("SELECT a.* FROM ops_assignments a JOIN ops_assignment_recipients r ON r.assignment=a.id WHERE a.school=? AND r.student=? AND a.id=? AND a.status='published'",account.school,account.student,clean(input.id));
      const text=clean(input.body,8000), pupil=student(account.school,account.student)!;
      check(assignment&&matchesClass(assignment,pupil)&&text,'Assignment or submission unavailable.',403);
      const previous=get('SELECT score FROM ops_submissions WHERE assignment=? AND student=?',assignment.id,account.student);
      check(previous?.score==null,'A graded submission cannot be replaced.',409);
      run('INSERT INTO ops_submissions(assignment,student,body,submitted) VALUES (?,?,?,?) ON CONFLICT(assignment,student) DO UPDATE SET body=excluded.body,submitted=excluded.submitted',assignment.id,account.student,text,now());
      ev(a,'ASSIGNMENT_SUBMITTED',assignment.id);return {ok:true};
     }
     throw new OpsError(404,'Unknown student operation.');
    }));
   }
   let a=access.identity(req);check(a&&['principal','teacher'].includes(a.role),'Sign in as school staff.',401);
   const route=url.pathname.slice('/staff/api/ops/'.length);
   if(req.method==='GET'){
    if(route==='file')return download(res,visibleFile(a,undefined,url.searchParams.get('id')??''),url.searchParams.get('preview')==='1');
    if(route==='workspace'){
     const requested=url.searchParams.get('date');
     return send(200,staffView(a,validDate(requested)?requested:today(a.school)));
    }
    throw new OpsError(404,'Unknown staff operation.');
   }
   check(req.method==='POST','Method unavailable.',405);
   const input=await body(req);
   a=access.identity(req);check(a,'Staff session ended.',401);
   const actor=a;
   if(route==='extract-letter'){
    principal(actor);const item=leaveFor(actor.school,clean(input.id));
    check(item?.file&&['awaiting-extraction','requires-clarification','awaiting-approval'].includes(item.status),'Leave letter unavailable.',404);
    const file=visibleFile(actor,undefined,item.file);
    if(item.extracted){const previous=json(item.extracted);if(previous.source==='local OCR/text extraction')return send(200,{ok:true,replayed:true});check(!previous.start,'External extraction is already recorded.',409);}
    throttle('leave-extraction:'+actor.id);
    const result=await extractionJob(file.name,Buffer.from(file.data));
    check(result.text.trim(),'No readable text was extracted. Review the original letter.');
    const current=access.identity(req);check(current?.id===actor.id&&current.role==='principal','Staff session ended.',401);
    return send(200,tx(()=>{
     const changed=run("UPDATE ops_leave SET extracted=?,status=CASE WHEN status='awaiting-extraction' THEN 'requires-clarification' ELSE status END WHERE id=? AND school=? AND extracted IS NULL AND status IN ('awaiting-extraction','requires-clarification','awaiting-approval')",JSON.stringify({summary:result.text.slice(0,4500),source:'local OCR/text extraction'}),item.id,actor.school);
     check(changed.changes,'The request has changed. Reload the inbox.',409);
     ev(actor,'LEAVE_INFORMATION_EXTRACTED',item.id,{source:'local OCR/text extraction',manualDateReview:true});return {ok:true};
    }));
   }
   return send(200,tx(()=>{
    if(route==='leave')return leaveAction(actor,input);
    if(route==='propose')return proposal(actor,input,false);
    if(route==='proposal-action')return decideProposal(actor,input);
    if(route==='offer')return response(actor,input);
    if(route==='assignment')return assignment(actor,input);
    if(route==='instruction')return instruction(actor,input);
    if(route==='ack')return readNotice(actor,null,input);
    if(route==='student-invite')return inviteStudent(actor,input,origin);
    if(route==='link'){
     principal(actor);const record=teacher(actor.school,clean(input.teacher)),member=clean(input.member);
     check(record&&member&&linked(actor.school,{member}),'Choose an imported teacher and active teacher account.');
     check(!get('SELECT 1 FROM hub_teachers WHERE school=? AND member=? AND identifier<>? AND archived=0',actor.school,member,record.identifier),'This account is linked to a different teacher.',409);
     check(!record.member||record.member===member,'This teacher is linked to a different account.',409);
     run('UPDATE hub_teachers SET member=?,updated=? WHERE school=? AND identifier=?',member,now(),actor.school,record.identifier);
     ev(actor,'TEACHER_ACCOUNT_LINKED',record.identifier,{member});return {ok:true};
    }
    throw new OpsError(404,'Unknown staff operation.');
   }));
  }catch(error){
   if(error instanceof OpsError)return send(error.status,{error:error.message});
   console.error('Operations:',error instanceof Error?error.message:'Unknown error');
   return send(500,{error:'The school operation could not be completed.'});
  }
 }
 return {handle,tick};
}
