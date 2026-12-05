import {geminiFailure,GeminiError,type Reasoner} from './agents-model.ts';
import {extractionJob} from './hub.ts';
import {DEMO_ACCOUNTS} from './demo-seed.ts';

import {readFileSync} from 'node:fs';
import {createHash,randomBytes,scryptSync,timingSafeEqual} from 'node:crypto';
import type {IncomingMessage,ServerResponse} from 'node:http';
import type {DatabaseSync,SQLInputValue} from 'node:sqlite';
type Row=Record<string,any>;
type Actor={id:string;school:string;role:string};
type Access={identity:(req:IncomingMessage)=>Actor|undefined;origin:(req:IncomingMessage)=>string;attachment:(actor:Actor,id:string)=>Row|undefined};
type Config={school?:string;token?:string;maxPeriods?:number;reasoner?:Reasoner;providerStatus?:()=>unknown;localStudyEvents?:boolean;demo?:boolean};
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
 {
  const cols=(table:string)=>new Set((db.prepare('PRAGMA table_info('+table+')').all() as Row[]).map(r=>String(r.name)));
  const add=(table:string,col:string,def:string)=>{if(!cols(table).has(col))db.exec('ALTER TABLE '+table+' ADD COLUMN '+col+' '+def);};
  add('ops_assignments','kind',"TEXT NOT NULL DEFAULT 'Assignment'");
  const qInfo=db.prepare('PRAGMA table_info(ops_academic_questions)').all() as Row[];
  if(qInfo.some(r=>r.name==='assignment'&&r.notnull===1)){
   db.exec(`PRAGMA foreign_keys=OFF;
    CREATE TABLE ops_academic_questions_new(id TEXT PRIMARY KEY,school TEXT NOT NULL,student TEXT NOT NULL,teacher TEXT NOT NULL,assignment TEXT REFERENCES ops_assignments(id),question TEXT NOT NULL,created TEXT NOT NULL,reply TEXT,answered TEXT,subject TEXT,attachment TEXT,follow_up TEXT,status TEXT NOT NULL DEFAULT 'open',resolved TEXT,FOREIGN KEY(school,student) REFERENCES hub_students(school,identifier));
    INSERT INTO ops_academic_questions_new(id,school,student,teacher,assignment,question,created,reply,answered) SELECT id,school,student,teacher,assignment,question,created,reply,answered FROM ops_academic_questions;
    DROP TABLE ops_academic_questions;
    ALTER TABLE ops_academic_questions_new RENAME TO ops_academic_questions;
    PRAGMA foreign_keys=ON;`);
  }
  add('ops_academic_questions','subject','TEXT');
  add('ops_academic_questions','attachment','TEXT');
  add('ops_academic_questions','follow_up','TEXT');
  add('ops_academic_questions','status',"TEXT NOT NULL DEFAULT 'open'");
  add('ops_academic_questions','resolved','TEXT');
  add('ops_student_requests','attachment','TEXT');
  add('ops_student_requests','status',"TEXT NOT NULL DEFAULT 'submitted'");
  add('ops_student_requests','subject','TEXT');
  add('ops_student_requests','recipient','TEXT');
  add('ops_student_requests','duration_days','INTEGER');
  add('ops_student_requests','end_date','TEXT');
  add('ops_consultations','subject','TEXT');
  add('ops_consultations','activity','TEXT');
  add('ops_consultations','attachment','TEXT');
  add('ops_consultations','alt_date','TEXT');
  add('ops_consultations','alt_start','TEXT');
  add('ops_consultations','alt_end','TEXT');
  add('ops_consultations','duration_minutes','INTEGER');
  add('ops_study_clock','mode',"TEXT NOT NULL DEFAULT 'focus'");
  add('ops_study_clock','planned_ms','INTEGER NOT NULL DEFAULT 1500000');
  add('ops_study_clock','break_ms','INTEGER NOT NULL DEFAULT 300000');
  add('ops_study_clock','subject','TEXT');
  add('ops_study_clock','topic','TEXT');
  add('ops_study_clock','task_id','TEXT');
  add('ops_study_clock','exam_id','TEXT');
  add('ops_study_clock','goal','TEXT');
  add('ops_study_clock','paused_at','INTEGER');
  add('ops_focus_sessions','mode',"TEXT NOT NULL DEFAULT 'focus'");
  add('ops_focus_sessions','planned_ms','INTEGER NOT NULL DEFAULT 0');
  add('ops_focus_sessions','subject','TEXT');
  add('ops_focus_sessions','topic','TEXT');
  add('ops_focus_sessions','task_id','TEXT');
  add('ops_focus_sessions','exam_id','TEXT');
  add('ops_focus_sessions','goal','TEXT');
  add('ops_focus_sessions','started','TEXT');
  add('ops_study_tasks','subject','TEXT');
  add('ops_study_tasks','topic','TEXT');
  add('ops_study_tasks','exam_id','TEXT');
  add('ops_study_tasks','priority',"TEXT DEFAULT 'normal'");
  add('ops_study_tasks','duration_minutes','INTEGER DEFAULT 30');
  add('ops_study_tasks','source',"TEXT DEFAULT 'personal'");
  add('ops_group_offers','portion','TEXT');
  add('ops_group_offers','estimated_hours','REAL');
  add('ops_group_offers','deadline','TEXT');
  add('ops_group_offers','clarification','TEXT');
  add('ops_group_offers','proposed_deadline','TEXT');
 }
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
  if(get("SELECT 1 FROM ops_consultations WHERE school=? AND teacher=? AND date=? AND start<? AND end>? AND status='confirmed'",s,t,date,period.end,period.start))return 'A confirmed consultation overlaps this period.';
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
   const types:Record<string,string>={pdf:'application/pdf',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',doc:'application/msword',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',xls:'application/vnd.ms-excel',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',ppt:'application/vnd.ms-powerpoint',csv:'text/csv',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',txt:'text/plain',tiff:'image/tiff',tif:'image/tiff'};
   mime=types[ext??''];
   const encoded=typeof input.data==='string'?input.data:'';
   check(mime&&/^[A-Za-z0-9+/]+={0,2}$/.test(encoded),'Choose a supported document, presentation, spreadsheet, or image file.');
   content=Buffer.from(encoded,'base64');check(content.length>0&&content.length<=5*1024*1024,'Attachments are limited to 5 MB.');
   if(ext==='pdf')check(content.subarray(0,5).toString()==='%PDF-','Invalid PDF.');
   if(ext==='docx'||ext==='xlsx'||ext==='pptx')check(content.subarray(0,2).toString()==='PK','Invalid Office Open XML document.');
   if(ext==='doc'||ext==='xls'||ext==='ppt')check(content.subarray(0,4).equals(Buffer.from([208,207,17,224])),'Invalid Office document.');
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
 function proposal(a:Actor,input:Row,external:boolean,workflowRunner=false){
  if(!external&&!workflowRunner)principal(a);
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
  const origin=external?'external-agent':workflowRunner?'school-workflow':'principal-manual';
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
   const event=ev(a,'ASSIGNMENT_GRADED',old.id,{student:pupil});
   run("UPDATE ops_resubmission_reviews SET status='reviewed',updated=? WHERE assignment=? AND student=? AND status='submitted'",now(),old.id,pupil);
   notices(a.school,null,pupil,'feedback-released',event,'Marks and feedback are available for '+old.title+'.');return {ok:true};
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
  const existingTargets=get('SELECT students FROM ops_assignment_targets WHERE assignment=?',id);
  const targetIds=input.students===undefined?(existingTargets?json(existingTargets.students):null):input.students;
  const classRoster=old?.status==='published'?[]:roster(a.school,slot);
  check(input.students===undefined||old?.status!=='published','The audience is locked after publication.',409);
  check(targetIds===null||old?.status==='published'||Array.isArray(targetIds)&&targetIds.length>0&&targetIds.every(key=>classRoster.some(p=>p.identifier===key)),'Select students enrolled in the assignment’s class.',403);
  const kind=clean(input.kind,40)||old?.kind||'Assignment';
  check(['Assignment','Project','Seminar','Presentation','Practical','Group Work','Remedial'].includes(kind),'Choose a valid academic work type.');
  if(old){
   check(!get('SELECT 1 FROM ops_submissions WHERE assignment=? AND score>?',id,maximum),'Existing grades exceed the new maximum.',409);
   run('UPDATE ops_assignments SET title=?,instructions=?,due=?,maximum=?,attachment=?,status=?,updated=?,kind=? WHERE id=?',title,instructions,new Date(due).toISOString(),maximum,file,status,now(),kind,id);
  }else run('INSERT INTO ops_assignments(id,school,teacher,class,section,subject,title,instructions,due,maximum,attachment,status,updated,kind) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',id,a.school,t.identifier,slot.class,slot.section,slot.subject,title,instructions,new Date(due).toISOString(),maximum,file,status,now(),kind);
  if(input.students!==undefined){
   if(targetIds===null)run('DELETE FROM ops_assignment_targets WHERE assignment=?',id);
   else run('INSERT INTO ops_assignment_targets VALUES (?,?) ON CONFLICT(assignment) DO UPDATE SET students=excluded.students',id,JSON.stringify(targetIds));
  }
  run('INSERT INTO ops_assignment_history(assignment,actor,version,at) VALUES (?,?,?,?)',id,a.id,JSON.stringify({old,title,instructions,due,maximum,file,status}),now());
  if(status==='published'&&old?.status!=='published'){
   for(const pupil of classRoster.filter(p=>targetIds===null||targetIds.includes(p.identifier))){run('INSERT OR IGNORE INTO ops_assignment_recipients VALUES (?,?)',id,pupil.identifier);notices(a.school,null,pupil.identifier,'assignment-published',id,title+' is available.');}
   ev(a,'ASSIGNMENT_PUBLISHED',id,{class:slot.class,section:slot.section,subject:slot.subject});
  }else{
   const event=ev(a,old?'ASSIGNMENT_UPDATED':'ASSIGNMENT_CREATED',id);
   if(status==='published'&&old)for(const r of all('SELECT student FROM ops_assignment_recipients WHERE assignment=?',id))notices(a.school,null,r.student,'assignment-updated',event,title+' has been updated.');
  }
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
   const event=ev(a,old?'ATTENDANCE_CORRECTED':'ATTENDANCE_RECORDED',p.identifier,{student:pupil.identifier,date,prior:old?.status??null,status:input.status,reason});
   if(input.status==='absent')ev(a,'STUDENT_ABSENT',p.identifier,{student:pupil.identifier,date},event);
   notices(a.school,null,pupil.identifier,'attendance-update',event,'Attendance updated for '+p.subject+' on '+date+'.');return {ok:true};
  }
  const note=clean(input.note,2000);check(note&&['lesson-complete','missed-lesson','syllabus-progress','observation'].includes(input.action),'Enter a valid academic update.');
  check(input.action!=='observation'||pupil,'Select a student for this observation.');
  const id=uuid();run('INSERT INTO ops_progress VALUES (?,?,?,?,?,?,?,?,?)',id,a.school,p.identifier,t.identifier,pupil?.identifier??null,date,input.action,note,now());
  ev(a,'ACADEMIC_PROGRESS_UPDATED',id,{period:p.identifier,date,kind:input.action});return {ok:true};
 }
 function personalItem(a:Actor,input:Row){
  check(a.role==='teacher','Teacher access required.',403);
  const existing=input.id?get('SELECT * FROM ops_personal_items WHERE school=? AND owner=? AND id=?',a.school,a.id,clean(input.id)):null;
  check(!input.id||existing,'Personal item unavailable.',404);
  if(input.action==='status'){
   check(existing&&['open','complete','archived'].includes(input.status),'Invalid item status.');
   run('UPDATE ops_personal_items SET status=?,updated=? WHERE id=?',input.status,now(),existing.id);
   return {id:existing.id};
  }
  const title=clean(input.title,150), details=clean(input.details,8000), kind=existing?.kind??input.kind;
  const due=input.due||null, minutes=input.minutes===''||input.minutes==null?null:Number(input.minutes);
  check(input.action==='save'&&title&&['task','note'].includes(kind),'Enter a title and item type.');
  check(due===null||kind==='task'&&validDate(due),'Choose a valid task deadline.');
  check(minutes===null||kind==='task'&&Number.isInteger(minutes)&&minutes>=1&&minutes<=10080,'Enter an estimate between 1 and 10,080 minutes.');
  const id=existing?.id??uuid();
  if(existing)run('UPDATE ops_personal_items SET title=?,details=?,due=?,minutes=?,updated=? WHERE id=?',title,details,due,minutes,now(),id);
  else run("INSERT INTO ops_personal_items VALUES (?,?,?,?,?,?,?,?,'open',?)",id,a.school,a.id,kind,title,details,due,minutes,now());
  return {id};
 }
 function departmentLead(a:Actor){
  return get(`SELECT l.department FROM ops_department_leads l
   JOIN hub_teachers t ON t.school=l.school AND t.identifier=l.teacher AND t.department=l.department
   WHERE l.school=? AND t.member=? AND t.archived=0`,a.school,a.id);
 }
 function staffTasks(a:Actor,input:Row){
  if(input.action==='lead'){
   principal(a);
   const target=teacher(a.school,clean(input.teacher));
   check(target&&linked(a.school,target)&&target.department?.trim(),'Link a teacher with a recorded department first.',409);
   if(input.enabled===true)run('INSERT INTO ops_department_leads VALUES (?,?,?) ON CONFLICT(school,teacher) DO UPDATE SET department=excluded.department',a.school,target.identifier,target.department);
   else {check(input.enabled===false,'Choose whether to grant or revoke access.');run('DELETE FROM ops_department_leads WHERE school=? AND teacher=?',a.school,target.identifier);}
   ev(a,input.enabled?'DEPARTMENT_LEAD_GRANTED':'DEPARTMENT_LEAD_REVOKED',target.identifier);
   return {ok:true};
  }
  if(input.action==='assign'){
   const lead=departmentLead(a);
   check(a.role==='principal'||lead,'Department lead or principal access required.',403);
   const target=teacher(a.school,clean(input.teacher));
   check(target&&target.member!==a.id&&linked(a.school,target)&&(a.role==='principal'||target.department===lead?.department),'Teacher is outside your task assignment scope.',403);
   const title=clean(input.title,150),details=clean(input.details,3000),due=input.due||null;
   check(title&&details&&(due===null||validDate(due)),'Provide a task title, instructions, and a valid optional due date.');
   const id=uuid();
   run('INSERT INTO ops_staff_tasks(id,school,sender,recipient,title,details,due,created) VALUES (?,?,?,?,?,?,?,?)',id,a.school,a.id,target.member,title,details,due,now());
   notices(a.school,target.member,null,'staff-task',id,title);
   ev(a,'STAFF_TASK_ASSIGNED',id);
   return {id};
  }
  const task=get('SELECT * FROM ops_staff_tasks WHERE school=? AND id=? AND recipient=?',a.school,clean(input.id),a.id);
  check(task,'Task unavailable.',404);
  check(input.action==='seen'||input.action==='accept','Choose a valid task response.');
  run('UPDATE ops_staff_tasks SET seen=COALESCE(seen,?),accepted=COALESCE(accepted,?) WHERE id=?',now(),input.action==='accept'?now():null,task.id);
  if(input.action==='accept'&&!task.accepted){
   notices(a.school,task.sender,null,'staff-task-accepted',task.id,task.title+' was accepted.');
   principalNotice(a.school,'staff-task-accepted',task.id,task.title+' was accepted.');
   ev(a,'STAFF_TASK_ACCEPTED',task.id);
  }
  return {ok:true};
 }
 function classCoordination(school:string,weekly:Row[]){
  const classes=new Map(weekly.map(slot=>[JSON.stringify([slot.class,slot.section]),slot]));
  return [...classes.values()].map(slot=>({
   class:slot.class,section:slot.section,
   teachers:all(`SELECT DISTINCT t.name,t.identifier,p.subject,m.id member
    FROM hub_timetable p JOIN hub_teachers t ON t.school=p.school AND t.identifier=p.teacher AND t.archived=0
    LEFT JOIN staff_members m ON m.id=t.member AND m.school=t.school AND m.role='teacher' AND m.status='active'
    WHERE p.school=? AND p.class=? AND p.section=? AND p.archived=0 ORDER BY t.name,p.subject`,school,slot.class,slot.section),
   commitments:all(`SELECT a.id,a.title,a.subject,a.due,a.teacher,r.student
    FROM ops_assignments a JOIN ops_assignment_recipients r ON r.assignment=a.id
    JOIN hub_students p ON p.school=a.school AND p.identifier=r.student AND p.class=a.class AND p.section=a.section AND p.archived=0
    WHERE a.school=? AND a.class=? AND a.section=? AND a.status='published'
    ORDER BY a.due,a.id,r.student`,school,slot.class,slot.section)
  }));
 }
 function studentMessagePlan(a:Actor,input:Row){
  const t=self(a), body=clean(input.message,1500);
  const scope=slots(a.school,t.identifier);
  const accessible=[...new Map(scope.flatMap(slot=>roster(a.school,slot)).map(pupil=>[pupil.identifier,pupil])).values()];
  const key=clean(input.recipient,150).toLowerCase();
  const isClass=key.startsWith('class ');
  const recipients=accessible.filter(p=>isClass?key==='class '+[p.class,p.section].filter(Boolean).join(' ').toLowerCase():[p.name.toLowerCase(),p.identifier.toLowerCase()].includes(key));
  check(body&&recipients.length&&(isClass||recipients.length===1),'Enter a message and a unique student name, student ID, or assigned class such as Class 8 A.');
  const id=uuid();
  run('INSERT INTO ops_teacher_plans(id,school,owner,payload,created) VALUES (?,?,?,?,?)',id,a.school,a.id,JSON.stringify({kind:'student-message',message:body,students:recipients.map(p=>p.identifier)}),Date.now());
  return {plan:{id,kind:'student-message',details:body,recipients:recipients.map(p=>({id:p.identifier,name:p.name}))}};
 }
 function performanceEvidence(a:Actor,id:string){
  const t=self(a), pupil=student(a.school,id);
  const subjects=new Set(slots(a.school,t.identifier).filter(p=>pupil&&matchesClass(p,pupil)).map(p=>p.subject));
  check(pupil&&subjects.size,'Student is outside your teaching scope.',404);
  const marks=all('SELECT identifier,subject,assessment,score,total,updated FROM hub_marks WHERE school=? AND student=? AND archived=0 ORDER BY identifier',a.school,id).filter(row=>subjects.has(row.subject));
  const submissions=all(`SELECT x.id,x.title,x.subject,x.due,x.maximum,s.score,s.feedback,s.submitted FROM ops_assignments x
   JOIN ops_assignment_recipients r ON r.assignment=x.id AND r.student=? LEFT JOIN ops_submissions s ON s.assignment=x.id AND s.student=r.student
   WHERE x.school=? AND x.teacher=? AND x.status='published' AND x.class=? AND x.section=? ORDER BY x.id`,id,a.school,t.identifier,pupil.class,pupil.section).map(row=>({...row,overdue:!row.submitted&&Date.parse(row.due)<Date.now()}));
  const attendance=all('SELECT date,period,status,reason,updated FROM ops_register WHERE school=? AND student=? AND recorder=? ORDER BY date,period',a.school,id,a.id).filter(row=>{
   const period=effectiveSlot(a.school,row.date,row.period);
   return period&&matchesClass(period,pupil)&&subjects.has(period.subject);
  });
  return {student:id,marks,submissions,attendance};
 }
 function supportAction(a:Actor,input:Row){
  const id=clean(input.student), evidence=performanceEvidence(a,id);
  const version=hash(JSON.stringify(evidence));
  const history=(key:string,type:string)=>ev(a,type,key,{},key);
  if(input.action==='prepare'){
   const previous=get("SELECT id FROM ops_student_support WHERE school=? AND owner=? AND student=? AND evidence_hash=? AND status='awaiting-approval'",a.school,a.id,id,version);
   if(previous)return {id:previous.id};
   const key=uuid();
   run("INSERT INTO ops_student_support(id,school,owner,student,evidence,evidence_hash,status,updated) VALUES (?,?,?,?,?,?,'awaiting-approval',?)",key,a.school,a.id,id,JSON.stringify(evidence),version,now());
   history(key,'STUDENT_SUPPORT_PREPARED');
   return {id:key};
  }
  const plan=get('SELECT * FROM ops_student_support WHERE school=? AND owner=? AND student=? AND id=?',a.school,a.id,id,clean(input.id));
  check(plan,'Support plan unavailable.',404);
  if(input.action==='reject'){
   check(plan.status==='awaiting-approval','Only a pending plan can be dismissed.',409);
   run("UPDATE ops_student_support SET status='dismissed',updated=? WHERE id=?",now(),plan.id);
   history(plan.id,'STUDENT_SUPPORT_DISMISSED');
   return {id:plan.id};
  }
  if(input.action==='reverse'){
   if(plan.status==='reversed')return {id:plan.id};
   check(['applied','review-due'].includes(plan.status),'This plan cannot be reversed.',409);
   const task=get('SELECT * FROM ops_personal_items WHERE school=? AND owner=? AND id=?',a.school,a.id,plan.task);
   check(task&&hash(JSON.stringify(task))===plan.task_version,'The follow-up task changed. Review it in My Personal Space.',409);
   personalItem(a,{action:'status',id:task.id,status:'archived'});
   run("UPDATE ops_student_support SET status='reversed',updated=? WHERE id=?",now(),plan.id);
   history(plan.id,'STUDENT_SUPPORT_REVERSED');
   return {id:plan.id};
  }
  check(input.action==='approve','Choose a valid support action.');
  if(['applied','review-due'].includes(plan.status))return {id:plan.id};
  check(plan.status==='awaiting-approval'&&version===plan.evidence_hash,'Student records changed. Prepare a fresh support plan.',409);
  const due=input.reviewDate,details=clean(input.details,3000);
  check(validDate(due)&&due>=today(a.school)&&details,'Enter follow-up instructions and a review date.');
  const pupil=student(a.school,id)!;
  const created=personalItem(a,{action:'save',kind:'task',title:'Follow up with '+pupil.name,details,due});
  const task=get('SELECT * FROM ops_personal_items WHERE id=? AND owner=?',created.id,a.id);
  check(task,'The follow-up task could not be verified.',500);
  run("UPDATE ops_student_support SET status='applied',review_date=?,task=?,task_version=?,updated=? WHERE id=?",due,task.id,hash(JSON.stringify(task)),now(),plan.id);
  history(plan.id,'STUDENT_SUPPORT_APPROVED');
  history(plan.id,'STUDENT_SUPPORT_APPLIED');
  return {id:plan.id};
 }
 function teacherQuickAction(a:Actor,request:string,context:Row){
  const command=request.replace(/[.!?]+$/,'').trim().toLowerCase();
  if(/^(?:review|show) this student[’']s (?:performance|attendance and marks|outstanding work)$/.test(command)){
   const studentId=clean(context.student);
   if(!studentId)return {question:'Open a student profile first, then try that request again.'};
   if(command.startsWith('review'))tx(()=>supportAction(a,{action:'prepare',student:studentId}));
   else performanceEvidence(a,studentId);
   return {page:'students',student:studentId,profileTab:command.endsWith('outstanding work')?'work':command.startsWith('review')?'support':'marks',message:'Opened the student’s authorized records.'};
  }
  const navigation=[
   [/^(?:show|open)(?: me)? (?:my )?(?:students|roster)$/,'students','Opened your assigned students.'],
   [/^(?:show|open)(?: me)? (?:my )?classes$/,'classes','Opened your classes.'],
   [/^(?:show|open)(?: me)? (?:my )?(?:academic work|assignments|grading)$/,'assignments','Opened Academic Work.'],
   [/^(?:show|open)(?: me)? (?:my )?(?:personal space|tasks|notes)$/,'personal','Opened My Personal Space.'],
   [/^(?:show|open)(?: me)? (?:my )?(?:schedule|timetable|today’s schedule)$/,'timetable','Opened your schedule.'],
   [/^(?:show|open)(?: me)? (?:my )?attendance$/,'attendance','Opened the attendance register.'],
   [/^(?:show|open)(?: me)? (?:my )?(?:messages|communication)$/,'communication','Opened communication.'],
   [/^(?:show|open)(?: me)? (?:my )?(?:leave requests|documents)$/,'leave','Opened Documents & Requests.']
  ] as const;
  const destination=navigation.find(([pattern])=>pattern.test(command));
  if(destination)return {page:destination[1],message:destination[2]};
  const studentMessage=/^(?:please\s+)?(?:message|send a message to)\s+([^:\n]+):\s*([\s\S]+)$/i.exec(request);
  if(studentMessage)return tx(()=>studentMessagePlan(a,{recipient:studentMessage[1],message:studentMessage[2]}));
  const finishTask=/^(?:please\s+)?(?:complete|mark complete) (?:my )?task\s*:\s*(.+)$/i.exec(request);
  if(finishTask){
   const matches=all("SELECT id,title FROM ops_personal_items WHERE school=? AND owner=? AND kind='task' AND status='open' AND lower(title)=lower(?)",a.school,a.id,finishTask[1].trim());
   if(matches.length!==1)return {question:'Use the exact title of one open private task.'};
   tx(()=>personalItem(a,{action:'status',id:matches[0].id,status:'complete'}));
   return {message:'Completed “'+matches[0].title+'”.',page:'personal'};
  }
  const dateRequest=/^(?:show|open)(?: me)? (?:my )?(?:schedule|timetable) (?:for|on) (\d{4}-\d{2}-\d{2})$/.exec(command);
  if(dateRequest&&validDate(dateRequest[1]))return {page:'timetable',date:dateRequest[1],message:'Opened your schedule for '+dateRequest[1]+'.'};
  return null;
 }
 async function planTeacherRequest(a:Actor,input:Row,req:IncomingMessage){
  const t=self(a);
  const request=typeof input.request==='string'?input.request.trim():'';
  check(request.length>=5&&request.length<=2400,'Enter a request between 5 and 2,400 characters.');
  const quick=teacherQuickAction(a,request,input);
  if(quick)return {mode:'Workspace actions',...quick};
  const day=today(a.school);
  const periods=slots(a.school,t.identifier).map(p=>({id:p.identifier,class:p.class,section:p.section,subject:p.subject}));
  let draft:Row;
  if(config.reasoner){
   throttle('teacher-assistant:'+a.id);
   try{
    draft=await config.reasoner.generate({
     instructions:'Plan one teacher action using the supplied request and period IDs. Supported actions: create a private task, create a private note, or prepare one whole-class assignment for teacher-confirmed publication. Never infer missing assignment instructions, class, subject, deadline with timezone, or maximum marks. Ask a question if required details are missing, multiple actions are requested, or a request is unsupported. Use YYYY-MM-DD for optional private task dates, and an ISO timestamp with timezone for assignment deadlines. Return empty strings for irrelevant fields.',
     context:{request,today:day,timezone:timezone(a.school),periods},
     schema:{type:'object',properties:{kind:{type:'string',enum:['task','note','assignment','clarify']},title:{type:'string'},details:{type:'string'},due:{type:'string'},period:{type:'string'},maximum:{type:'string'}},required:['kind','title','details','due','period','maximum']}
    }) as Row;
   }catch{throw new OpsError(503,'Gemini is unavailable. Please try again or use the workspace forms.');}
  }else{
   const match=/^(?:please\s+)?(?:create|add) (?:a )?(?:private )?(task|note)\s*:\s*(.+)$/is.exec(request);
   if(!match)return {mode:'Basic commands',question:'Try “Show my students”, “Show schedule for 2026-12-07”, “Add a task: Prepare Friday’s lesson”, or “Message Class 8 A: Bring your textbook”.'};
   draft={kind:match[1].toLowerCase(),title:match[2].split(/\r?\n/,1)[0],details:match[2].split(/\r?\n/).slice(1).join('\n')};
  }
  const current=access.identity(req);
  check(current?.id===a.id&&current.school===a.school&&current.role==='teacher','Your teacher session ended.',401);
  const mode=config.reasoner?config.reasoner.name:'Basic commands';
  check(draft&&['task','note','assignment','clarify'].includes(draft.kind),'The assistant returned an unsupported action.',422);
  if(draft.kind==='clarify')return {mode,question:clean(draft.details,500)||'Please provide more details for this action.'};
  const title=clean(draft.title,150),details=clean(draft.details,5000),due=clean(draft.due,40);
  check(title,'The assistant needs a title for this action.',422);
  if(draft.kind!=='assignment'){
   const saved=tx(()=>personalItem(a,{action:'save',kind:draft.kind,title,details,due:draft.kind==='task'?due:undefined}));
   return {mode,message:'Created private '+draft.kind+' “'+title+'”.',...saved};
  }
  const period=periods.find(p=>p.id===draft.period),maximum=Number(draft.maximum);
  check(period&&details&&/(Z|[+-]\d{2}:\d{2})$/i.test(due)&&Date.parse(due)>Date.now()&&maximum>0&&maximum<=1000,'Confirm an assigned class, subject, future deadline and maximum marks in your request.',422);
  const id=uuid();
  const payload={action:'publish',period:period.id,title,instructions:details,due,maximum};
  tx(()=>run('INSERT INTO ops_teacher_plans(id,school,owner,payload,created) VALUES (?,?,?,?,?)',id,a.school,a.id,JSON.stringify(payload),Date.now()));
  return {mode,plan:{id,title,details,due,maximum,className:period.class+' '+period.section,subject:period.subject}};
 }
 function catchUpEvidence(a:Actor,input:Row){
  const t=self(a), slot=slots(a.school,t.identifier).find(p=>p.identifier===input.period);
  check(slot,'Choose one of your assigned classes and subjects.',403);
  const from=input.from,to=input.to,minimum=Number(input.minimum);
  check(validDate(from)&&validDate(to)&&from<=to&&to<=today(a.school)&&Date.parse(to)-Date.parse(from)<=31*86400000,'Choose up to 32 school dates ending today or earlier.');
  check(Number.isInteger(minimum)&&minimum>=1&&minimum<=30,'Choose a minimum between 1 and 30 missed periods.');
  const absences=all("SELECT student,period,date FROM ops_register WHERE school=? AND date BETWEEN ? AND ? AND status='absent' ORDER BY date,period",a.school,from,to);
  const effective=new Map<string,Row[]>();
  for(const {date} of absences)if(!effective.has(date))effective.set(date,timetable(a.school,date));
  const matching=absences.filter(row=>effective.get(row.date)?.some(p=>p.identifier===row.period&&p.teacher===t.identifier&&matchesClass(p,slot)&&p.subject===slot.subject));
  const recipients=roster(a.school,slot).map(student=>{
   const records=matching.filter(row=>row.student===student.identifier);
   return {id:student.identifier,name:student.name,missed:records.length,records:records.map(row=>({period:row.period,date:row.date}))};
  }).filter(row=>row.missed>=minimum);
  return {slot,recipients};
 }
 function planCatchUp(a:Actor,input:Row){
  const criteria={period:clean(input.period),from:input.from,to:input.to,minimum:Number(input.minimum)};
  const {slot,recipients}=catchUpEvidence(a,criteria);
  if(!recipients.length)return {message:'No students met the threshold in the recorded period attendance. Missing and excused entries are excluded.'};
  const title=clean(input.title,150),details=clean(input.details,5000),due=clean(input.due,40),maximum=Number(input.maximum),followUp=input.followUp||null;
  check(title&&details&&Date.parse(due)>Date.now()&&maximum>0&&maximum<=1000,'Enter assignment details, future deadline, and maximum marks.');
  check(followUp===null||validDate(followUp)&&followUp>=today(a.school),'Choose a current or future follow-up date.');
  const id=uuid();
  const payload={action:'publish',period:slot.identifier,title,instructions:details,due,maximum,students:recipients.map(row=>row.id),criteria,followUp};
  run('INSERT INTO ops_teacher_plans(id,school,owner,payload,created) VALUES (?,?,?,?,?)',id,a.school,a.id,JSON.stringify(payload),Date.now());
  return {plan:{id,title,details,due,maximum,className:slot.class+' '+slot.section,subject:slot.subject,recipients,followUp}};
 }
 function confirmTeacherPlan(a:Actor,input:Row){
  const t=self(a);
  const plan=get('SELECT * FROM ops_teacher_plans WHERE id=? AND school=? AND owner=?',clean(input.id),a.school,a.id);
  check(plan,'This proposal is unavailable.',404);
  if(plan.result)return json(plan.result);
  const payload=json(plan.payload);
  if(payload.kind==='student-message'){
   check(Date.now()-plan.created<=15*60000,'This message preview expired. Prepare it again.',409);
   const authorized=new Set(slots(a.school,t.identifier).flatMap(slot=>roster(a.school,slot).map(p=>p.identifier)));
   check(payload.students.every((id:string)=>authorized.has(id)),'Student enrollment or your teaching scope changed. Prepare a fresh message.',409);
   for(const id of payload.students)notices(a.school,null,id,'teacher-message',plan.id,payload.message);
   ev(a,'TEACHER_MESSAGE_SENT',plan.id,{recipients:payload.students.length});
   const result={kind:'student-message',count:payload.students.length};
   run('UPDATE ops_teacher_plans SET result=? WHERE id=?',JSON.stringify(result),plan.id);
   return result;
  }
  check(Date.now()-plan.created<=15*60000&&Date.parse(payload.due)>Date.now(),'This proposal expired. Ask the assistant to prepare it again.',409);
  if(payload.criteria){
   const {recipients}=catchUpEvidence(a,payload.criteria);
   check(JSON.stringify(recipients.map(row=>row.id))===JSON.stringify(payload.students),'Attendance or class membership changed. Review a fresh proposal.',409);
  }
  const result=assignment(a,payload);
  const followUp=payload.followUp?personalItem(a,{action:'save',kind:'task',title:'Review catch-up work: '+payload.title,due:payload.followUp}):null;
  const outcome={...result,followUp:followUp?.id??null};
  run('UPDATE ops_teacher_plans SET result=? WHERE id=?',JSON.stringify(outcome),plan.id);
  return outcome;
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
  const approvedMarks=current?all('SELECT student,subject,assessment,score,total,updated FROM hub_marks WHERE school=? AND archived=0 LIMIT 3000',a.school).filter(m=>pupils.some(p=>p.identifier===m.student&&weekly.some(slot=>matchesClass(slot,p)&&slot.subject===m.subject))):[];
  const isMine=(p:Row)=>current?.identifier===p.teacher;
  const overrides=all('SELECT * FROM ops_overrides WHERE school=? AND date>=? ORDER BY date LIMIT 150',a.school,lead?'0000-01-01':new Date(Date.parse(today(a.school))-30*86400000).toISOString().slice(0,10)).map(r=>({...r,original:json(r.original),updated:json(r.updated)})).filter(r=>lead||isMine(r.original)||isMine(r.updated));
  const requests=all('SELECT l.*,t.name teacher_name FROM ops_leave l JOIN hub_teachers t ON t.identifier=l.teacher AND t.school=l.school WHERE l.school=? AND (?=1 OR l.member=?) ORDER BY l.created DESC LIMIT 100',a.school,lead?1:0,a.id);
  const proposals=lead?all('SELECT * FROM ops_proposals WHERE school=? ORDER BY created DESC LIMIT 100',a.school).map(p=>({...p,candidates:json(p.candidates),changes:json(p.changes),offers:all('SELECT id,teacher,status,rank,responded FROM ops_offers WHERE proposal=? ORDER BY rank',p.id)})):[];
  const offers=lead?[]:all('SELECT o.id,o.proposal,o.status,o.reason,o.responded,p.date,p.period,p.deadline,p.changes FROM ops_offers o JOIN ops_proposals p ON p.id=o.proposal WHERE p.school=? AND o.member=? AND o.status<>? ORDER BY p.created DESC LIMIT 120',a.school,a.id,'queued').map(o=>{
   const base=recurring(a.school).find(row=>row.identifier===o.period);
   return {...o,slot:base?proposeFields(base,json(o.changes)):null};
  });
  const assignments=current?all('SELECT * FROM ops_assignments WHERE school=? AND teacher=? ORDER BY updated DESC LIMIT 100',a.school,current.identifier).filter(p=>permitted(a,current,p)).map(p=>({...p,targets:json(get('SELECT students FROM ops_assignment_targets WHERE assignment=?',p.id)?.students),recipients:all(`SELECT r.student,s.body,s.score,s.feedback,s.submitted,v.accepted,(SELECT h.file FROM ops_submission_history h WHERE h.assignment=r.assignment AND h.student=r.student ORDER BY h.id DESC LIMIT 1) answerFile
   FROM ops_assignment_recipients r LEFT JOIN ops_submissions s ON s.assignment=r.assignment AND s.student=r.student
   LEFT JOIN ops_assignment_receipts v ON v.assignment=r.assignment AND v.student=r.student WHERE r.assignment=?`,p.id)})):[];
  const dept=lead?null:departmentLead(a)?.department;
  const taskTeachers=lead||dept?all(`SELECT t.identifier,t.name,t.department,l.department lead_department
   FROM hub_teachers t JOIN staff_members m ON m.school=t.school AND m.id=t.member AND m.status='active' AND m.role='teacher'
   LEFT JOIN ops_department_leads l ON l.school=t.school AND l.teacher=t.identifier AND l.department=t.department
   WHERE t.school=? AND t.archived=0 AND m.id<>? AND (?=1 OR t.department=?) ORDER BY t.name`,a.school,a.id,lead?1:0,dept??null):[];
  const heartbeat=get('SELECT last_seen FROM ops_agent_health WHERE school=?',a.school)?.last_seen;
  return {role:a.role,date,today:today(a.school),timezone:timezone(a.school),teacher:current&&{identifier:current.identifier,name:current.name,department:current.department,subject:current.subject,qualification:current.qualification},weekly,classes:[...assigned.values()],students:pupils,
   coordination:current?classCoordination(a.school,weekly):[],
   studentRequests:lead?all('SELECT r.*,p.name FROM ops_student_requests r JOIN hub_students p ON p.school=r.school AND p.identifier=r.student WHERE r.school=? ORDER BY r.created DESC',a.school):[],
   groupTasks:current?groupTasks(a):[],
   resubmissions:current?all('SELECT r.*,x.title,x.class,x.section,x.subject FROM ops_resubmission_reviews r JOIN ops_assignments x ON x.id=r.assignment WHERE x.school=? AND x.teacher=? ORDER BY r.created DESC',a.school,current.identifier).filter(x=>permitted(a,current,x)):[],
   extensions:current?all('SELECT e.*,x.title,x.class,x.section,x.subject FROM ops_extensions e JOIN ops_assignments x ON x.id=e.assignment WHERE x.school=? AND x.teacher=? ORDER BY e.created DESC',a.school,current.identifier).filter(x=>permitted(a,current,x)):[],
   resources:current?all('SELECT * FROM ops_learning_resources WHERE school=? AND teacher=? ORDER BY created DESC',a.school,current.identifier).filter(x=>permitted(a,current,x)):[],
   academicCalendar:current?all('SELECT * FROM ops_academic_calendar WHERE school=? AND teacher=? ORDER BY date,start',a.school,current.identifier).filter(x=>permitted(a,current,x)):[],
   consultations:current?all('SELECT * FROM ops_consultations WHERE school=? AND teacher=? ORDER BY date,start',a.school,current.identifier):[],
   academicQuestions:current?all("SELECT q.*,COALESCE(x.title,q.subject,'Academic question') title FROM ops_academic_questions q LEFT JOIN ops_assignments x ON x.id=q.assignment WHERE q.school=? AND q.teacher=? ORDER BY q.created DESC",a.school,current.identifier).filter(row=>pupilSet.has(row.student)):[],
   supportPlans:current?all('SELECT id,student,status,evidence,review_date,updated FROM ops_student_support WHERE school=? AND owner=? ORDER BY updated DESC LIMIT 100',a.school,a.id).filter(row=>pupilSet.has(row.student)).map(row=>({...row,evidence:json(row.evidence)})):[],
   workflows:lead?all(`SELECT id,kind,source,entity,status,summary,updated FROM ops_workflow_runs
    WHERE school=? AND kind NOT IN ('support-follow-up','support-refresh') AND (kind<>'overdue' OR id=(SELECT id FROM ops_workflow_runs WHERE school=? AND kind='overdue' ORDER BY created DESC LIMIT 1))
    ORDER BY updated DESC LIMIT 40`,a.school,a.school).map(row=>({...row,steps:all('SELECT status,summary,created FROM ops_workflow_steps WHERE workflow=? ORDER BY seq',row.id)})):[],
   attendanceReviews:lead?[]:all(`SELECT r.id,r.subject,r.evidence,p.name FROM ops_attendance_reviews r
    JOIN hub_students p ON p.school=r.school AND p.identifier=r.student AND p.archived=0
    WHERE r.school=? AND r.recipient=? AND r.status='open' ORDER BY r.updated DESC`,a.school,a.id).map(row=>({...row,evidence:json(row.evidence)})),
   taskTeachers,departmentLead:dept??null,
   staffTasks:all(`SELECT t.*,s.name sender_name,r.name recipient_name FROM ops_staff_tasks t
    JOIN staff_members s ON s.id=t.sender JOIN staff_members r ON r.id=t.recipient
    WHERE t.school=? AND (?=1 OR t.sender=? OR t.recipient=?) ORDER BY t.created DESC LIMIT 100`,a.school,lead?1:0,a.id,a.id).map(row=>({...row,incoming:row.recipient===a.id})),
   personal:lead?[]:all("SELECT id,kind,title,details,due,minutes,status FROM ops_personal_items WHERE school=? AND owner=? ORDER BY updated DESC",a.school,a.id),
   teacherAssistant:lead?undefined:{gemini:Boolean(config.reasoner)},
   timetable:timetable(a.school,date).filter(p=>lead||isMine(p)),regular:lead?recurring(a.school):weekly,overrides,requests,proposals,offers,assignments,notices:inbox(a.school,a.id,null),
   progress:current?all('SELECT * FROM ops_progress WHERE school=? AND teacher=? ORDER BY created DESC LIMIT 200',a.school,current.identifier):[],
   registers:current?all('SELECT student,period,date,status,reason FROM ops_register WHERE school=? AND recorder=? ORDER BY date DESC LIMIT 300',a.school,a.id):[],
   canonicalAttendance,marks:approvedMarks,
   academics:current?all('SELECT title,subject,kind,date,notes FROM hub_academics WHERE school=? AND archived=0 ORDER BY date LIMIT 200',a.school).filter(r=>subjectSet.has(r.subject)):[],
   members:lead?all("SELECT id,name FROM staff_members WHERE school=? AND role='teacher' AND status='active' ORDER BY name",a.school):[],
   teachers:lead?all('SELECT identifier,name,member,subject FROM hub_teachers WHERE school=? AND archived=0 ORDER BY name',a.school):[],
   agentReviews:lead&&get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='coord_agent_reviews'")?all('SELECT r.type,r.status,a.status agent_status,a.model,a.recommendation,a.error,a.updated FROM coord_local_reviews r LEFT JOIN coord_agent_reviews a ON a.event=r.event WHERE r.school=? ORDER BY r.updated DESC LIMIT 20',a.school):[],
   schoolId:lead?a.school:undefined,agent:lead?{provider:config.providerStatus?.(),configured:config.school===a.school&&Boolean(config.token),lastSeen:heartbeat??null,connected:!!heartbeat&&Date.now()-Date.parse(heartbeat)<120000,
    pending:get('SELECT COUNT(*) count FROM ops_events WHERE school=? AND acked IS NULL',a.school)?.count,
    failures:all("SELECT entity,payload,created FROM ops_events WHERE school=? AND type IN ('EXECUTION_FAILED','REPLANNING_REQUIRED','TIMETABLE_CONFLICT_DETECTED') ORDER BY seq DESC LIMIT 20",a.school)}:undefined};
 }
 const workflowEvents:Record<string,'coverage'|'attendance'>={
  SUBSTITUTION_REQUIRED:'coverage',REPLANNING_REQUIRED:'coverage',
  ATTENDANCE_RECORDED:'attendance',ATTENDANCE_CORRECTED:'attendance'
 };
 const dateShift=(day:string,offset:number)=>new Date(Date.parse(day)+offset*86400000).toISOString().slice(0,10);
 function enqueueWorkflow(school:string,kind:'coverage'|'attendance'|'overdue'|'support-follow-up'|'support-refresh',source:'event'|'manual'|'scheduled',key:string,actor:string,entity:string,payload:Row){
  const id=uuid(), stamp=now();
  const inserted=run(`INSERT OR IGNORE INTO ops_workflow_runs(id,school,kind,source,trigger_key,actor,entity,payload,status,summary,created,updated)
   VALUES (?,?,?,?,?,?,?,?,'queued','School trigger recorded.',?,?)`,id,school,kind,source,key,actor,entity,JSON.stringify(payload),stamp,stamp);
  if(inserted.changes)run('INSERT INTO ops_workflow_steps(workflow,status,summary,created) VALUES (?,?,?,?)',id,'queued','School trigger recorded.',stamp);
  return {id:inserted.changes?id:get('SELECT id FROM ops_workflow_runs WHERE school=? AND kind=? AND trigger_key=?',school,kind,key)?.id};
 }
 function workflowStep(work:Row,status:string,summary:string){
  if(work.status===status&&work.summary===summary)return;
  const stamp=now();
  run('UPDATE ops_workflow_runs SET status=?,summary=?,updated=? WHERE id=?',status,summary,stamp,work.id);
  run('INSERT INTO ops_workflow_steps(workflow,status,summary,created) VALUES (?,?,?,?)',work.id,status,summary,stamp);
 }
 function manualWorkflow(a:Actor,input:Row){
  principal(a);
  if(input.kind==='attendance')return enqueueWorkflow(a.school,'attendance','manual',uuid(),a.id,today(a.school),{});
  const leave=leaveFor(a.school,clean(input.leave)),day=input.date;
  check(input.kind==='coverage'&&leave?.status==='approved'&&validDate(day)&&day>=today(a.school)&&day>=leave.start&&day<=leave.end,'Select an approved leave request and a valid coverage date.');
  return enqueueWorkflow(a.school,'coverage','manual',uuid(),a.id,leave.id,{date:day});
 }
 function queueSchoolTriggers(){
  const seq=get('SELECT seq FROM ops_workflow_cursor WHERE id=1')?.seq??0;
  const events=all('SELECT * FROM ops_events WHERE seq>? ORDER BY seq LIMIT 250',seq);
  for(const event of events){
   if(config.localStudyEvents&&!(config.token&&event.school===config.school))queueLocalStudyEvent(event);
   if(['ASSIGNMENT_GRADED','ASSIGNMENT_SUBMITTED','ATTENDANCE_RECORDED','ATTENDANCE_CORRECTED'].includes(event.type)){
    const id=json(event.payload)?.student;
    if(typeof id==='string')enqueueWorkflow(event.school,'support-refresh','event',event.id,event.actor??'system',id,{});
   }
   if(event.type==='APPROVED_IMPORT_REVIEW')enqueueWorkflow(event.school,'support-refresh','event',event.id,event.actor??'system',event.entity,{schoolWide:true});
   const kind=Object.hasOwn(workflowEvents,event.type)?workflowEvents[event.type]:undefined;
   if(!kind)continue;
   const previous=event.type==='REPLANNING_REQUIRED'?proposalFor(event.school,event.entity):null;
   if(event.type==='REPLANNING_REQUIRED'&&previous?.origin!=='school-workflow')continue;
   enqueueWorkflow(event.school,kind,'event',event.id,event.actor??'system',previous?.leave_id??event.entity,{...json(event.payload),retryPeriod:previous?.period});
  }
  if(events.length)run('INSERT INTO ops_workflow_cursor VALUES (1,?) ON CONFLICT(id) DO UPDATE SET seq=excluded.seq',events.at(-1)!.seq);
  for(const {id:school} of all('SELECT id FROM staff_schools')){
   const day=today(school), minute=now().slice(0,16);
   for(const plan of all("SELECT id,owner FROM ops_student_support WHERE school=? AND status='applied' AND review_date<=?",school,day)){
    enqueueWorkflow(school,'support-follow-up','scheduled',plan.id,plan.owner,plan.id,{});
   }
   for(const entry of [{kind:'attendance' as const,current:day,next:dateShift(day,1)},{kind:'overdue' as const,current:minute,next:new Date(Date.parse(minute+'Z')+15*60000).toISOString().slice(0,16)}]){
    const schedule=get('SELECT next_run FROM ops_workflow_schedules WHERE school=? AND kind=?',school,entry.kind);
    if(schedule&&schedule.next_run>entry.current)continue;
    enqueueWorkflow(school,entry.kind,'scheduled',entry.current,'system',day,{});
    run('INSERT INTO ops_workflow_schedules VALUES (?,?,?,?) ON CONFLICT(school,kind) DO UPDATE SET last_run=excluded.last_run,next_run=excluded.next_run',school,entry.kind,entry.current,entry.next);
   }
  }
 }
 function queueLocalStudyEvent(event:Row){
  let kind:string,students:Row[];
  if(event.type==='ASSIGNMENT_GRADED'||event.type==='STUDENT_ABSENT'){
   const {student:id,date}=json(event.payload)??{};
   const pupil=typeof id==='string'?student(event.school,id):undefined;
   if(!pupil)return;
   if(event.type==='STUDENT_ABSENT'&&!get("SELECT 1 FROM ops_register WHERE school=? AND student=? AND date=? AND period=? AND status='absent'",event.school,id,date,event.entity))return;
   kind=event.type==='STUDENT_ABSENT'?'recovery':'performance';
   students=[pupil];
  }else if(event.type==='EXAMINATION_SCHEDULED'||event.type==='EXAMINATION_RESCHEDULED'){
   const exam=get("SELECT class,section FROM ops_academic_calendar WHERE school=? AND id=? AND status='published' AND date>=?",event.school,event.entity,today(event.school));
   if(!exam)return;
   kind='revision';students=roster(event.school,exam);
  }else return;
  for(const pupil of students){
   if(get('SELECT 1 FROM ops_plan_triggers WHERE event=? AND student=?',event.id,pupil.identifier))continue;
   const evidence=planEvidence(event.school,pupil.identifier,kind);
   if(!studyTasks(event.school,kind,evidence).tasks.length)continue;
   const result=requestPlan({school:event.school,id:pupil.identifier,role:'student'},kind);
   run('INSERT INTO ops_plan_triggers VALUES (?,?,?)',event.id,pupil.identifier,result.id);
  }
 }
 function coverageCandidates(school:string,leave:Row,period:Row,day:string){
   const attempted=new Set(all(`SELECT o.teacher FROM ops_offers o JOIN ops_proposals p ON p.id=o.proposal
    WHERE p.school=? AND p.period=? AND p.date=? AND o.status IN ('declined','expired')`,school,period.identifier,day).map(o=>o.teacher));
   const daily=timetable(school,day);
   return all('SELECT identifier FROM hub_teachers WHERE school=? AND archived=0 ORDER BY identifier',school)
    .filter(t=>t.identifier!==leave.teacher&&!attempted.has(t.identifier)&&!eligibility(school,t.identifier,period,day))
    .map(t=>({teacher:t.identifier,load:daily.filter(p=>p.teacher===t.identifier).length}))
    .sort((x,y)=>x.load-y.load||x.teacher.localeCompare(y.teacher)).slice(0,12);
 }
 function coveragePeriods(school:string,leave:Row,input:Row){
  return recurring(school).filter(p=>p.teacher===leave.teacher&&p.day===weekdays[new Date(input.date+'T12:00:00Z').getUTCDay()]&&(!input.retryPeriod||p.identifier===input.retryPeriod));
 }
 function runCoverage(work:Row,a:Actor,input:Row,rankings=new Map<string,Map<string,number>>()){

  const day=input.date,leave=leaveFor(a.school,work.entity);
  check(leave&&validDate(day),'Coverage references are unavailable.',404);
  if(leave.status!=='approved'||day<today(a.school)||day<leave.start||day>leave.end){workflowStep(work,'completed','The approved absence is no longer actionable.');return;}
  const periods=coveragePeriods(a.school,leave,input);
  let awaiting=0, unresolved=0;
  for(const period of periods){
   if(get('SELECT 1 FROM ops_overrides WHERE school=? AND period=? AND date=?',a.school,period.identifier,day))continue;
   const previous=all('SELECT id,status FROM ops_proposals WHERE school=? AND period=? AND date=?',a.school,period.identifier,day);
   if(previous.some(p=>['pending','offering','reserved'].includes(p.status))){awaiting++;continue;}
   if(input.retryPeriod&&previous.some(p=>p.status==='unresolved'&&!get('SELECT 1 FROM ops_offers WHERE proposal=?',p.id))){unresolved++;continue;}
   const candidates=coverageCandidates(a.school,leave,period,day);
   const order=rankings.get(period.identifier);
   if(order)candidates.sort((x,y)=>(order.get(x.teacher)??Infinity)-(order.get(y.teacher)??Infinity)||x.load-y.load);
   if(!candidates.length){
    unresolved++;
    principalNotice(a.school,'coverage-needs-attention',period.identifier+':'+day,'No eligible substitute for '+period.subject+' · '+period.class+period.section+' · '+day+' '+period.start+'.');
    continue;
   }
   if(previous.some(p=>p.status==='withdrawn')&&work.source!=='manual'){unresolved++;continue;}
   const deadline=new Date(Date.now()+60*60000).toISOString();
   proposal(a,{leave:leave.id,period:period.identifier,date:day,workflow:work.id,strategy:'sequential',deadline,candidates},false,true);
   awaiting++;
  }
  workflowStep(work,unresolved?'needs-attention':awaiting?'awaiting-approval':'completed',
   unresolved?unresolved+' period(s) still need coverage. '+awaiting+' proposal(s) in review.':awaiting?awaiting+' period(s) have proposals in the coverage queue.':'All applicable periods are already resolved.');
 }
 function runAttendanceReview(work:Row,a:Actor){
  const day=today(a.school),start=dateShift(day,-6);
  const configured=Number(json(get('SELECT settings FROM hub_profile WHERE school=?',a.school)?.settings??'{}')?.policies?.attendanceReviewThreshold);
  const threshold=Number.isInteger(configured)&&configured>=1&&configured<=30?configured:2;
  const matches=new Map<string,{member:string;student:string;period:Row;evidence:Row[]}>();
  const calendar=new Map<string,Row[]>();
  for(const row of all("SELECT student,date,period FROM ops_register WHERE school=? AND date BETWEEN ? AND ? AND status='absent' ORDER BY date,period",a.school,start,day)){
   if(!calendar.has(row.date))calendar.set(row.date,timetable(a.school,row.date));
   const period=calendar.get(row.date)?.find(p=>p.identifier===row.period), pupil=student(a.school,row.student);
   const target=period?teacher(a.school,period.teacher):null;
   if(!period||!pupil||!matchesClass(period,pupil)||!target||!linked(a.school,target))continue;
   const key=JSON.stringify([target.member,pupil.identifier,period.class,period.section,period.subject]);
   if(!matches.has(key))matches.set(key,{member:target.member,student:pupil.identifier,period,evidence:[]});
   matches.get(key)!.evidence.push({date:row.date,period:row.period,time:period.start});
  }
  const previous=all('SELECT * FROM ops_attendance_reviews WHERE school=? AND status=?',a.school,'open');
  let count=0;
  for(const row of matches.values()){
   if(row.evidence.length<threshold)continue;
   const p=row.period,id=uuid(),evidence=JSON.stringify(row.evidence);
   const existing=get('SELECT * FROM ops_attendance_reviews WHERE school=? AND recipient=? AND student=? AND class=? AND section=? AND subject=?',a.school,row.member,row.student,p.class,p.section,p.subject);
   if(!existing||existing.status!=='open'||existing.evidence!==evidence){
    run(`INSERT INTO ops_attendance_reviews VALUES (?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(school,recipient,student,class,section,subject) DO UPDATE SET evidence=excluded.evidence,status='open',updated=excluded.updated`,id,a.school,row.member,row.student,p.class,p.section,p.subject,evidence,'open',now());
    if(!existing||existing.status!=='open')notices(a.school,row.member,null,'attendance-review',id,'Recorded absences need review. Open your Action inbox.');
   }
   count++;
  }
  for(const row of previous){
   const match=matches.get(JSON.stringify([row.recipient,row.student,row.class,row.section,row.subject]));
   if(!match||match.evidence.length<threshold)run("UPDATE ops_attendance_reviews SET status='closed',updated=? WHERE id=?",now(),row.id);
  }
  workflowStep(work,'completed',count+' teacher review item(s) supported by recorded period attendance.');
 }
 function stepWorkflows(){
  tx(queueSchoolTriggers);
  for(const candidate of all("SELECT id FROM ops_workflow_runs WHERE status='queued' AND (?=0 OR kind<>'coverage' OR school=?) ORDER BY created,id LIMIT 25",config.reasoner?1:0,config.token?config.school??'':'')){
   try{tx(()=>{
    const work=get("SELECT * FROM ops_workflow_runs WHERE id=? AND status='queued'",candidate.id);
    if(!work)return;
    const a={id:'system',school:work.school,role:'system'};
    workflowStep(work,'running','Validating school records and selecting the required tools.');
    if(work.kind==='coverage')runCoverage(work,a,json(work.payload));
    else if(work.kind==='attendance')runAttendanceReview(work,a);
    else if(work.kind==='support-follow-up'){
     const plan=get("SELECT * FROM ops_student_support WHERE school=? AND id=? AND status='applied'",work.school,work.entity);
     if(plan){
      try{performanceEvidence({id:plan.owner,school:work.school,role:'teacher'},plan.student);}
      catch(error){if(!(error instanceof OpsError))throw error;workflowStep(work,'needs-attention','The original teacher no longer has access to this student.');return;}
      run("UPDATE ops_student_support SET status='review-due',updated=? WHERE id=?",now(),plan.id);
      notices(work.school,plan.owner,null,'student-support-review',plan.id,'A student support follow-up is due. Open Support History on the student profile.');
     }
     workflowStep(work,'completed',plan?'Follow-up recorded in the teacher’s inbox.':'No active follow-up remained.');
    }
    else if(work.kind==='support-refresh'){
     const pending=all("SELECT * FROM ops_student_support WHERE school=? AND (?=1 OR student=?) AND status='awaiting-approval'",work.school,json(work.payload).schoolWide?1:0,work.entity);
     for(const plan of pending){
      let evidence;
      try{evidence=performanceEvidence({id:plan.owner,school:work.school,role:'teacher'},plan.student);}
      catch(error){if(!(error instanceof OpsError))throw error;}
      if(!evidence||hash(JSON.stringify(evidence))!==plan.evidence_hash){
       run("UPDATE ops_student_support SET status='needs-review',updated=? WHERE id=?",now(),plan.id);
       notices(work.school,plan.owner,null,'student-support-stale',plan.id,'Student records changed. Prepare a fresh support plan before approving.');
      }
     }
     workflowStep(work,'completed','Checked pending support plans for changes in evidence.');
    }
    else {
     const unresolved=get("SELECT COUNT(*) count FROM ops_proposals WHERE school=? AND date>=? AND status='unresolved'",a.school,today(a.school))?.count??0;
     workflowStep(work,unresolved?'needs-attention':'completed',unresolved+' unresolved coverage proposal(s) after expiry processing.');
    }
   });}catch(error){
    tx(()=>{
     const work=get('SELECT * FROM ops_workflow_runs WHERE id=?',candidate.id);
     if(!work)return;
     run('UPDATE ops_workflow_runs SET attempts=attempts+1 WHERE id=?',work.id);
     if(error instanceof OpsError||work.attempts>=2){
      workflowStep(work,'failed',error instanceof OpsError?error.message:'The workflow failed after three attempts.');
      principalNotice(work.school,'workflow-failed',work.id,'A school workflow needs review.');
     }
    });
   }
  }
  tx(()=>{
   for(const work of all("SELECT * FROM ops_workflow_runs WHERE kind='coverage' AND status='awaiting-approval'")){
    const input=json(work.payload);
    const proposals=all('SELECT status,id FROM ops_proposals WHERE school=? AND leave_id=? AND date=? AND (? IS NULL OR period=?)',work.school,work.entity,input.date,input.retryPeriod??null,input.retryPeriod??null);
    if(!proposals.length||proposals.some(p=>['pending','offering','reserved'].includes(p.status)))continue;
    const finalized=proposals.filter(p=>p.status==='finalized');
    const verified=finalized.length>0&&finalized.every(p=>get('SELECT 1 FROM ops_overrides WHERE school=? AND proposal=?',work.school,p.id))&&
     !all('SELECT DISTINCT period FROM ops_proposals WHERE school=? AND leave_id=? AND date=? AND (? IS NULL OR period=?)',work.school,work.entity,input.date,input.retryPeriod??null,input.retryPeriod??null).some(p=>!get('SELECT 1 FROM ops_overrides WHERE school=? AND period=? AND date=?',work.school,p.period,input.date));
    workflowStep(work,verified?'completed':'needs-attention',verified?'Verified the approved timetable changes.':'Coverage ended without a verified override for every proposal.');
   }
  });
 }
 let coverageBusy=false;
 async function stepCoverage(){
  if(!config.reasoner||coverageBusy)return;
  const work=get("SELECT * FROM ops_workflow_runs WHERE status='queued' AND kind='coverage' AND school<>? ORDER BY created,id LIMIT 1",config.token?config.school??'':'');
  if(!work)return;
  coverageBusy=true;
  try{
   const input=json(work.payload),leave=leaveFor(work.school,work.entity);
   const rankings=new Map<string,Map<string,number>>();
   let planner='Local constraints found no slots with multiple eligible substitutes.';
   if(leave?.status==='approved'&&validDate(input.date)&&input.date>=today(work.school)&&input.date>=leave.start&&input.date<=leave.end){
    const slots=coveragePeriods(work.school,leave,input).map(period=>({period:period.identifier,candidates:coverageCandidates(work.school,leave,period,input.date)})).filter(slot=>slot.candidates.length>1);
    if(slots.length){
     try{
      const reply=await config.reasoner.generate({
       instructions:'Rank the already eligible candidates, favoring lower workloads. Return one full permutation of zero-based candidate indexes per slot. Do not add candidates or propose timetable changes.',
       context:slots.map((slot,index)=>({slot:index,loads:slot.candidates.map(candidate=>candidate.load)})),
       schema:{type:'object',required:['slots'],properties:{slots:{type:'array',items:{type:'object',required:['slot','order'],properties:{slot:{type:'integer'},order:{type:'array',items:{type:'integer'}}}}}}}
      }) as {slots?:unknown}|null;
      check(Array.isArray(reply?.slots)&&reply.slots.length===slots.length,'Gemini returned an invalid coverage ranking.');
      for(const row of reply.slots){
       const slot=Number.isInteger(row?.slot)?slots[row.slot]:undefined;
       const order=row?.order;
       check(slot&&!rankings.has(slot.period)&&Array.isArray(order)&&order.length===slot.candidates.length&&new Set(order).size===order.length&&order.every(n=>Number.isInteger(n)&&n>=0&&n<slot.candidates.length),'Gemini returned an invalid coverage ranking.');
       rankings.set(slot.period,new Map(order.map((candidate,index)=>[slot.candidates[candidate].teacher,index])));
      }
      planner=config.reasoner.name+' ranked eligible substitutes. Local constraints will check the proposal again.';
     }catch(error){
      rankings.clear();
      planner=(error instanceof OpsError?error.message:geminiFailure(error))+' Using the local workload ranking for principal review.';
     }
    }
   }
   tx(()=>{
    const current=get("SELECT * FROM ops_workflow_runs WHERE id=? AND status='queued'",work.id);
    if(!current)return;
    workflowStep(current,'running',planner);
    runCoverage(current,{id:'system',school:current.school,role:'system'},input,rankings);
   });
  }catch(error){
   tx(()=>{
    const current=get("SELECT * FROM ops_workflow_runs WHERE id=? AND status='queued'",work.id);
    if(!current)return;
    run('UPDATE ops_workflow_runs SET attempts=attempts+1 WHERE id=?',work.id);
    if(error instanceof OpsError||current.attempts>=2){
     workflowStep(current,'failed',error instanceof OpsError?error.message:'The coverage workflow failed after three attempts.');
     principalNotice(work.school,'workflow-failed',work.id,'A coverage workflow needs review.');
    }
   });
  }finally{coverageBusy=false;}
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
 function calendarAction(a:Actor,input:Row){
  const t=self(a),old=input.id?get('SELECT * FROM ops_academic_calendar WHERE school=? AND teacher=? AND id=?',a.school,t.identifier,clean(input.id)):null;
  if(input.id)check(old&&old.status==='published'&&permitted(a,t,old),'Academic activity unavailable.',404);
  const period=old??slots(a.school,t.identifier).find(p=>p.identifier===input.period);
  check(period,'Select an assigned class and subject.');
  const cancel=input.action==='cancel';
  if(cancel)check(old,'Published activity required.');
  const kind=old?.kind??clean(input.kind),title=old?.title??clean(input.title),details=old?.details??clean(input.details,3000);
  check(['Examination','Project milestone','Seminar','Practical','Remedial session','Presentation'].includes(kind)&&title,'Choose an activity type and title.');
  const date=cancel?old!.date:input.date,start=cancel?old!.start:input.start,end=cancel?old!.end:input.end,room=cancel?old!.room:clean(input.room);
  check(validDate(date)&&validTime(start)&&validTime(end)&&start<end,'Enter a valid date and time range.');
  const id=old?.id??uuid(),stamp=now();
  if(!cancel){
   check(!isUnavailable(a.school,t.identifier,date),'Teacher is unavailable on this date.',409);
   check(!get("SELECT 1 FROM ops_academic_calendar WHERE school=? AND id<>? AND status='published' AND date=? AND start<? AND end>? AND (teacher=? OR (class=? AND section=?) OR (room<>'' AND room=?))",a.school,id,date,end,start,t.identifier,period.class,period.section,room),'An academic activity overlaps this time.',409);
   check(!get("SELECT 1 FROM ops_consultations WHERE school=? AND teacher=? AND date=? AND start<? AND end>? AND status='confirmed'",a.school,t.identifier,date,end,start),'A confirmed consultation overlaps this time.',409);
   check(!timetable(a.school,date).some(p=>p.start<end&&p.end>start&&(!(p.teacher===t.identifier&&matchesClass(p,period))&&(p.teacher===t.identifier||matchesClass(p,period)||room&&p.room===room))),'Another class is scheduled at this time.',409);
  }
  if(old)run('UPDATE ops_academic_calendar SET date=?,start=?,end=?,room=?,updated=?,status=? WHERE id=?',date,start,end,room,stamp,cancel?'cancelled':'published',id);
  else run("INSERT INTO ops_academic_calendar VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'published',?)",id,a.school,t.identifier,period.class,period.section,period.subject,kind,title,details,date,start,end,room,stamp);
  const status=cancel?'cancelled':old?'rescheduled':'scheduled';
  const event=ev(a,(kind==='Examination'?'EXAMINATION':'ACADEMIC_ACTIVITY')+'_'+status.toUpperCase(),id,{date,start,end},id);
  for(const p of roster(a.school,period))notices(a.school,null,p.identifier,'activity-'+status,event,title+' '+status+' · '+date+' '+start+'.');
  return {id,status};
 }
 function groupTasks(a:Actor):(Row & {members:Row[];files:Row[];offers:Row[];notes:Row[];reports:Row[]})[]{
  const teacherId=a.role==='teacher'?self(a).identifier:null;
  const rows=all("SELECT g.*,x.school,x.class,x.section,x.subject,x.teacher,x.title activity FROM ops_group_tasks g JOIN ops_assignments x ON x.id=g.assignment WHERE x.school=? AND x.status='published' AND (x.teacher=? OR (?='student' AND EXISTS(SELECT 1 FROM ops_group_members m WHERE m.task=g.id AND m.student=?)))",a.school,teacherId,a.role,a.id);
  return rows.filter(r=>a.role==='student'?matchesClass(r,student(a.school,a.id)??{}):permitted(a,{identifier:teacherId},r)).map(r=>({...r,
   members:all('SELECT p.identifier,p.name FROM ops_group_members m JOIN hub_students p ON p.school=? AND p.identifier=m.student AND p.archived=0 JOIN ops_assignment_recipients ar ON ar.assignment=? AND ar.student=m.student WHERE m.task=? AND p.class=? AND p.section=?',a.school,r.assignment,r.id,r.class,r.section),
   files:all("SELECT f.id,f.file,f.sender,f.recipient,d.name FROM ops_group_files f JOIN ops_files d ON d.id=f.file WHERE f.task=? AND (?='teacher' OR f.sender=? OR f.recipient=?) ORDER BY f.created DESC",r.id,a.role,a.id,a.id),
   offers:all("SELECT * FROM ops_group_offers WHERE task=? AND (?='teacher' OR sender=? OR recipient=?) ORDER BY created DESC",r.id,a.role,a.id,a.id),
   notes:all("SELECT id,author,body,created FROM ops_group_notes WHERE task=? ORDER BY created DESC LIMIT 40",r.id),
   reports:all("SELECT id,reporter,reason,status,created FROM ops_group_reports WHERE task=? AND (?='teacher' OR reporter=?) ORDER BY created DESC",r.id,a.role,a.id)}));
 }
 function groupAction(a:Actor,input:Row){
  if(input.action==='create'){
   const t=self(a),x=get("SELECT * FROM ops_assignments WHERE school=? AND id=? AND teacher=? AND status='published'",a.school,clean(input.assignment),t.identifier);
   check(x&&permitted(a,t,x),'Activity unavailable.',404);
   const ids=[...new Set(clean(input.members,3000).split(',').map(v=>v.trim()).filter(Boolean))],owner=clean(input.owner),title=clean(input.title);
   check(title&&ids.length>=2&&ids.length<=40&&ids.includes(owner),'Choose two or more participants, including the owner.');
   for(const id of ids)check(matchesClass(x,student(a.school,id)??{})&&get('SELECT 1 FROM ops_assignment_recipients WHERE assignment=? AND student=?',x.id,id),'Participant unavailable.');
   const id=uuid();run('INSERT INTO ops_group_tasks VALUES (?,?,?,?,?)',id,x.id,title,owner,now());
   for(const member of ids){run('INSERT INTO ops_group_members VALUES (?,?)',id,member);notices(a.school,null,member,'group-task',id,'You have a shared academic responsibility.');}
   ev(a,'GROUP_TASK_CREATED',id);return {id};
  }
  const g=groupTasks(a).find(t=>t.id===clean(input.task));check(g,'Shared task unavailable.',404);
  if(input.action==='share'){
   const recipient=clean(input.recipient);
   check(a.role==='student'&&g.members.some(m=>m.identifier===a.id)&&recipient!==a.id&&g.members.some(m=>m.identifier===recipient),'Choose a current group participant.',403);
   check(input.file?.name&&!input.file.staffAttachment,'Choose a local document.');
   const file=sourceFile({...a,id:'student:'+a.id},input.file),id=uuid();
   run('INSERT INTO ops_group_files VALUES (?,?,?,?,?,?)',id,g.id,file,a.id,recipient,now());
   notices(a.school,null,recipient,'group-file',id,'A group member shared material for '+g.title+'.');
   ev(a,'STUDENT_DOCUMENT_TRANSFERRED',id);return {id};
  }
  if(input.action==='revoke-file'){
   check(a.role==='student','Student required.',403);
   const removed=run('DELETE FROM ops_group_files WHERE task=? AND id=? AND sender=?',g.id,clean(input.id),a.id);
   check(removed.changes,'Shared file unavailable.',404);return {ok:true};
  }
  if(input.action==='note'){
   const bodyText=clean(input.body,1200);check(bodyText,'Enter a group note.');
   const id=uuid();run('INSERT INTO ops_group_notes VALUES (?,?,?,?,?)',id,g.id,a.id,bodyText,now());
   return {id};
  }
  if(input.action==='report'){
   check(a.role==='student','Student required.',403);
   const reason=clean(input.reason,1200);check(reason,'Describe the concern.');
   const id=uuid();run("INSERT INTO ops_group_reports VALUES (?,?,?,?,?,'open',?,NULL)",id,a.school,g.id,a.id,reason,now());
   const supervisor=teacher(a.school,g.teacher);if(supervisor?.member)notices(a.school,supervisor.member,null,'group-report',id,'A student reported a concern in '+g.title+'.');
   principalNotice(a.school,'group-report',id,'A student reported a group collaboration concern.');
   ev(a,'GROUP_COLLABORATION_REPORTED',id);return {id};
  }
  if(input.action==='offer'){
   const recipient=clean(input.recipient),reason=clean(input.reason,1200),portion=clean(input.portion,300)||null,deadline=clean(input.deadline,40)||null;
   const est=input.estimatedHours!==undefined&&input.estimatedHours!==''?Number(input.estimatedHours):null;
   check(a.role==='student'&&g.owner===a.id,'Only the owner may offer this task.',403);
   check(reason&&recipient!==a.id&&g.members.some(m=>m.identifier===recipient),'Select an eligible group member and give a reason.');
   check(!get("SELECT 1 FROM ops_group_offers WHERE task=? AND status IN ('offered','accepted')",g.id),'A handover is already pending.',409);
   const id=uuid(),stamp=now();run("INSERT INTO ops_group_offers(id,task,sender,recipient,reason,status,created,updated,portion,estimated_hours,deadline) VALUES (?,?,?,?,?,'offered',?,?,?,?,?)",id,g.id,a.id,recipient,reason,stamp,stamp,portion,Number.isFinite(est)?est:null,deadline);
   notices(a.school,null,recipient,'group-offer',id,'A group member requested a task handover.');ev(a,'GROUP_TRANSFER_REQUESTED',id);return {id};
  }
  const offer=g.offers.find(o=>o.id===clean(input.id));check(offer,'Offer unavailable.',404);
  const action=clean(input.action);
  check(g.owner===offer.sender&&g.members.some(m=>m.identifier===offer.recipient)&&g.members.some(m=>m.identifier===offer.sender),'Group membership or ownership changed.',409);
  if(action==='cancel-offer'){
   check((a.role==='student'&&offer.sender===a.id||a.role==='teacher')&&['offered','accepted'].includes(offer.status),'Cannot cancel this offer.',409);
   run("UPDATE ops_group_offers SET status='cancelled',updated=? WHERE id=?",now(),offer.id);
   notices(a.school,null,offer.recipient,'group-cancelled',offer.id,'The task handover offer was cancelled.');
   ev(a,'GROUP_TRANSFER_CANCELLED',offer.id);return {status:'cancelled'};
  }
  if(a.role==='student'){
   if(action==='clarify'||action==='propose'){
    check(offer.recipient===a.id&&offer.status==='offered','Offer already answered.',409);
    const note=clean(input.clarification??input.reason,1000),propDeadline=clean(input.proposedDeadline,40)||null;
    check(note||propDeadline,'Enter a clarification question or proposed deadline.');
    run('UPDATE ops_group_offers SET clarification=?,proposed_deadline=?,updated=? WHERE id=?',note||null,propDeadline,now(),offer.id);
    notices(a.school,null,offer.sender,'group-clarification',offer.id,'Your group partner responded with a question or proposal.');
    return {status:offer.status};
   }
   check(offer.recipient===a.id&&['accept','decline'].includes(action),'Recipient response required.',403);
   check(offer.status==='offered','Offer already answered.',409);
  }else{
   check(a.role==='teacher'&&['approve','reject'].includes(action),'Teacher approval required.',403);
   check(offer.status==='accepted','Recipient approval required.',409);
  }
  const status:Record<string,string>={accept:'accepted',decline:'declined',approve:'finalized',reject:'rejected'};
  if(action==='approve')run('UPDATE ops_group_tasks SET owner=? WHERE id=?',offer.recipient,g.id);
  run('UPDATE ops_group_offers SET status=?,updated=? WHERE id=?',status[action],now(),offer.id);
  for(const id of [offer.sender,offer.recipient])notices(a.school,null,id,'group-'+status[action],offer.id,'The handover was '+status[action]+'.');
  const supervisor=teacher(a.school,g.teacher);if(action==='accept'&&supervisor?.member)notices(a.school,supervisor.member,null,'group-approval',offer.id,'A group handover needs your approval.');
  ev(a,'GROUP_TRANSFER_'+status[action].toUpperCase(),offer.id);return {status:status[action]};
 }
 function consultationFits(c:Row,pupil?:Row){
  const clock=new Intl.DateTimeFormat('en-GB',{timeZone:timezone(c.school),hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date());
  return (c.date>today(c.school)||c.date===today(c.school)&&c.start>clock)&&!isUnavailable(c.school,c.teacher,c.date)&&
   !get("SELECT 1 FROM ops_academic_calendar WHERE school=? AND date=? AND start<? AND end>? AND status='published' AND (teacher=? OR (class=? AND section=?))",c.school,c.date,c.end,c.start,c.teacher,pupil?.class??null,pupil?.section??null)&&!timetable(c.school,c.date).some(p=>p.start<c.end&&p.end>c.start&&(p.teacher===c.teacher||pupil&&matchesClass(p,pupil)))&&
   !(pupil&&get("SELECT 1 FROM ops_consultations WHERE school=? AND student=? AND date=? AND start<? AND end>? AND id<>? AND status IN ('requested','confirmed')",c.school,pupil.identifier,c.date,c.end,c.start,c.id));
 }
 function consultationAction(a:Actor,input:Row){
  if(input.action==='publish'){
   const t=self(a),c={school:a.school,teacher:t.identifier,date:input.date,start:input.start,end:input.end};
   check(validDate(c.date)&&validTime(c.start)&&validTime(c.end)&&c.start<c.end,'Choose a valid date and time range.');
   check(consultationFits(c)&&!get("SELECT 1 FROM ops_consultations WHERE school=? AND teacher=? AND date=? AND start<? AND end>? AND status IN ('open','requested','confirmed')",a.school,t.identifier,c.date,c.end,c.start),'This time is unavailable.',409);
   const id=uuid();run("INSERT INTO ops_consultations(id,school,teacher,date,start,end,student,reason,status) VALUES (?,?,?,?,?,?,NULL,NULL,'open')",id,a.school,t.identifier,c.date,c.start,c.end);return {id};
  }
  if(input.action==='propose'){
   check(a.role==='student','Student required.',403);
   const pupil=student(a.school,a.id),t=teacher(a.school,clean(input.teacher));
   check(t&&linked(a.school,t)&&pupil&&slots(a.school,t.identifier).some(p=>matchesClass(p,pupil)),'Teacher unavailable.',404);
   const date=clean(input.date),start=clean(input.start),end=clean(input.end),reason=clean(input.reason,1200);
   const subject=clean(input.subject,100)||null,activity=clean(input.activity,120)||null;
   const duration=input.durationMinutes?Number(input.durationMinutes):null;
   check(validDate(date)&&validTime(start)&&validTime(end)&&start<end&&reason,'Enter a valid date, time range, and reason.');
   const candidate={id:'',school:a.school,teacher:t.identifier,date,start,end};
   check(consultationFits(candidate,pupil)&&!get("SELECT 1 FROM ops_consultations WHERE school=? AND teacher=? AND date=? AND start<? AND end>? AND status IN ('requested','confirmed')",a.school,t.identifier,date,end,start),'This time overlaps an existing commitment.',409);
   const attachment=input.file?.name?sourceFile({...a,id:'student:'+a.id},input.file):null;
   const id=uuid();
   run("INSERT INTO ops_consultations(id,school,teacher,date,start,end,student,reason,status,subject,activity,attachment,duration_minutes) VALUES (?,?,?,?,?,?,?,?,'requested',?,?,?,?)",id,a.school,t.identifier,date,start,end,a.id,reason,subject,activity,attachment,Number.isFinite(duration)?duration:null);
   notices(a.school,t.member,null,'consultation-request',id,'A student requested an academic discussion.');
   ev(a,'TEACHER_APPOINTMENT_REQUESTED',id);return {id,status:'requested'};
  }
  const c=get('SELECT * FROM ops_consultations WHERE school=? AND id=?',a.school,clean(input.id));
  check(c,'Consultation unavailable.',404);
  const t=teacher(a.school,c.teacher),pupil=student(a.school,a.role==='student'?a.id:c.student??'');
  if(a.role==='student'){
   check(t&&linked(a.school,t)&&pupil&&slots(a.school,c.teacher).some(p=>matchesClass(p,pupil)),'Consultation unavailable.',404);
   if(input.action==='request'){
    const reason=clean(input.reason,1200),subject=clean(input.subject,100)||null,activity=clean(input.activity,120)||null;
    check(reason,'Enter a discussion topic.');
    check(c.status==='open'&&consultationFits(c,pupil),'This slot is no longer available.',409);
    const attachment=input.file?.name?sourceFile({...a,id:'student:'+a.id},input.file):null;
    run("UPDATE ops_consultations SET student=?,reason=?,status='requested',subject=?,activity=?,attachment=? WHERE id=?",a.id,reason,subject,activity,attachment,c.id);
    notices(a.school,t.member,null,'consultation-request',c.id,'A student requested a consultation.');
    ev(a,'TEACHER_APPOINTMENT_REQUESTED',c.id);return {status:'requested'};
   }
   if(input.action==='accept-alternative'){
    check(c.student===a.id&&c.status==='alternative-proposed'&&c.alt_date&&c.alt_start&&c.alt_end,'No alternative time proposed.',409);
    const proposed={...c,date:c.alt_date,start:c.alt_start,end:c.alt_end};
    check(consultationFits(proposed,pupil),'The proposed time conflicts with your current schedule.',409);
    run("UPDATE ops_consultations SET date=?,start=?,end=?,status='confirmed' WHERE id=?",c.alt_date,c.alt_start,c.alt_end,c.id);
    notices(a.school,t.member,null,'consultation-confirmed',c.id,'Student accepted the proposed discussion time.');
    ev(a,'TEACHER_APPOINTMENT_CONFIRMED',c.id);return {status:'confirmed'};
   }
   check(c.student===a.id&&input.action==='cancel','Consultation unavailable.',404);
  }else check(self(a).identifier===c.teacher,'Consultation unavailable.',404);
  if(input.action==='propose-alternative'){
   check(a.role==='teacher'&&c.status==='requested','Request is not open for alternative time.',409);
   const altDate=clean(input.date),altStart=clean(input.start),altEnd=clean(input.end);
   check(validDate(altDate)&&validTime(altStart)&&validTime(altEnd)&&altStart<altEnd,'Enter a valid alternative date and time.');
   check(consultationFits({id:c.id,school:a.school,teacher:c.teacher,date:altDate,start:altStart,end:altEnd},pupil??undefined),'Alternative time conflicts with schedule.',409);
   run("UPDATE ops_consultations SET alt_date=?,alt_start=?,alt_end=?,status='alternative-proposed' WHERE id=?",altDate,altStart,altEnd,c.id);
   if(c.student)notices(a.school,null,c.student,'consultation-alternative',c.id,'Your teacher proposed an alternative time: '+altDate+' '+altStart+'–'+altEnd+'.');
   ev(a,'TEACHER_APPOINTMENT_ALTERNATIVE',c.id);return {status:'alternative-proposed'};
  }
  const action=clean(input.action),next:Record<string,string>={confirm:'confirmed',decline:'declined',cancel:'cancelled',complete:'completed'};
  check(Object.hasOwn(next,action),'Unknown consultation action.');
  check(action==='complete'?c.status==='confirmed':action==='cancel'?['open','requested','confirmed','alternative-proposed'].includes(c.status):c.status==='requested','Consultation status changed.',409);
  if(action==='confirm')check(pupil&&slots(a.school,c.teacher).some(p=>matchesClass(p,pupil))&&consultationFits(c,pupil),'The appointment conflicts with the current timetable.',409);
  run('UPDATE ops_consultations SET status=? WHERE id=?',next[action],c.id);
  if(c.student)notices(a.school,null,c.student,'consultation-'+action,c.id,'Your consultation was '+next[action]+'.');
  if(a.role==='student'&&t)notices(a.school,t.member,null,'consultation-cancel',c.id,'A student cancelled a consultation.');
  ev(a,'TEACHER_APPOINTMENT_'+next[action].toUpperCase(),c.id);return {status:next[action]};
 }
 function planEvidence(s:string,id:string,kind:string){
  const pupil=student(s,id);check(pupil,'Enrollment unavailable.',404);
  if(kind==='performance')return [...all('SELECT identifier,subject,assessment,score,total FROM hub_marks WHERE school=? AND student=? AND archived=0 ORDER BY identifier',s,id),...all("SELECT x.id,x.subject,x.title assessment,r.score,x.maximum total,r.feedback FROM ops_submissions r JOIN ops_assignments x ON x.id=r.assignment WHERE x.school=? AND r.student=? AND x.status='published' AND r.score IS NOT NULL ORDER BY x.id",s,id)];
  if(kind==='recovery')return all("SELECT date,period,status FROM ops_register WHERE school=? AND student=? AND status='absent' UNION SELECT h.date,h.period,h.status FROM hub_attendance h WHERE h.school=? AND h.student=? AND h.status='absent' AND h.archived=0 AND NOT EXISTS(SELECT 1 FROM ops_register r WHERE r.school=h.school AND r.student=h.student AND r.date=h.date AND r.period=h.period) ORDER BY date,period",s,id,s,id);
  check(kind==='revision','Unknown plan type.');
  return [...all("SELECT a.id,a.title,a.subject,a.due FROM ops_assignments a JOIN ops_assignment_recipients r ON r.assignment=a.id WHERE a.school=? AND r.student=? AND a.class=? AND a.section=? AND a.status='published' ORDER BY a.id",s,id,pupil.class,pupil.section),
   ...all("SELECT id,title,subject,date,start,end,details FROM ops_academic_calendar WHERE school=? AND class=? AND section=? AND kind='Examination' AND status='published' ORDER BY id",s,pupil.class,pupil.section)];
 }
 function studyTasks(school:string,kind:string,evidence:Row[]){
   const ranked=kind==='performance'
    ?evidence.filter(row=>Number(row.total)>0).sort((x,y)=>Number(x.score)/Number(x.total)-Number(y.score)/Number(y.total))
    :kind==='revision'?evidence.filter(row=>(row.due??row.date)>=today(school)).sort((x,y)=>String(x.due??x.date).localeCompare(String(y.due??y.date)))
    :evidence.slice().reverse();
   const taskSignals=new Map<string,{ageDays:number|null;scoreBand:number|null}>();
   for(const row of ranked){
    const title=(kind==='performance'
    ?'Review mistakes from '+row.assessment+' ('+row.subject+')'
    :kind==='revision'?'Set aside time for '+row.title+' before '+(row.due??row.date)
    :'Ask for the '+(effectiveSlot(school,row.date,row.period)?.subject??'class')+' material from '+row.date
    ).slice(0,200);
    if(taskSignals.has(title))continue;
    const day=row.due??row.date;
    const ageDays=typeof day==='string'?Math.round((Date.parse(day)-Date.parse(today(school)))/86400000):null;
    const scoreBand=kind==='performance'?Math.floor((Number(row.score)/Number(row.total))*4):null;
    taskSignals.set(title,{ageDays,scoreBand});
    if(taskSignals.size===5)break;
   }
   return {tasks:[...taskSignals.keys()],signals:[...taskSignals.values()]};
 }
 function proposeLocalStudyPlan(plan:Row,tasks:string[],source:string){
  const summary=(source==='local-rules'?'Local plan (rule-based)':'Gemini-ranked plan')+' based on your '+({performance:'recorded marks',revision:'upcoming assignments and exams',recovery:'recorded absences'}[plan.kind as 'performance'|'revision'|'recovery'])+'. Review the tasks before adding them to your planner.';
  run("UPDATE ops_student_plans SET summary=?,tasks=?,status='proposed',updated=? WHERE id=?",summary,JSON.stringify(tasks),now(),plan.id);
  notices(plan.school,null,plan.student,'study-plan',plan.id,'A study plan is ready for review.');
  ev({id:plan.student,school:plan.school,role:'student'},'STUDY_PLAN_PROPOSED',plan.id,{source});
 }
 function requestPlan(a:Actor,kind:string){
  const evidence=planEvidence(a.school,a.id,kind);
  check(evidence.length,'No relevant academic records are available for this plan.');
  const packed=JSON.stringify(evidence);
  const active=get("SELECT id,status FROM ops_student_plans WHERE school=? AND student=? AND kind=? AND evidence=? AND status IN ('requested','proposed')",a.school,a.id,kind,packed);
  const id=active?.id??uuid(), stamp=now();
  const external=config.school===a.school&&Boolean(config.token);
  if(!active){
   run("INSERT INTO ops_student_plans VALUES (?,?,?,?,'requested',?,NULL,NULL,?,?)",id,a.school,a.id,kind,packed,stamp,stamp);
   ev(a,'STUDENT_PLAN_REQUESTED',id,{kind});
  }
  const pending=external||Boolean(config.reasoner);
  if(!pending&&active?.status!=='proposed'){
   const {tasks}=studyTasks(a.school,kind,evidence);
   check(tasks.length,'No actionable academic records are available for this plan.');
   proposeLocalStudyPlan({id,school:a.school,student:a.id,kind},tasks,'local-rules');
  }
  return {id,page:'Study Planner',message:!pending||active?.status==='proposed'?'A study plan is ready to review.':'Study plan queued. Check back for your proposal.'};
 }
 let studyBusy=false;
 async function stepStudyPlans(){
  if(!config.reasoner||studyBusy)return;
  const plan=get(`SELECT p.*, COALESCE(r.attempts,0) attempts FROM ops_student_plans p
   LEFT JOIN ops_local_study_runs r ON r.plan=p.id
   WHERE p.status='requested' AND p.school<>? AND (r.next_at IS NULL OR r.next_at<=?)
   ORDER BY p.created,p.id LIMIT 1`,config.token?config.school??'':'',now());
  if(!plan)return;
  studyBusy=true;
  try{
   const current=planEvidence(plan.school,plan.student,plan.kind);
   check(plan.evidence===JSON.stringify(current),'Academic records changed. Request a fresh plan.',409);
   const {tasks,signals}=studyTasks(plan.school,plan.kind,current);
   check(tasks.length,'No actionable academic records remain.');
   // Only task numbers and calendar or performance signals leave the app.
   const answer=await config.reasoner.generate({
    instructions:'Select and rank the available study steps for this plan type. Return only unique zero-based indexes. Each signal refers to the step at the same index. Negative ageDays means a past date, while positive values indicate days until the deadline. A lower score band indicates a lower recorded result. Do not infer identities or create tasks.',
    context:{kind:plan.kind,steps:signals.map((signal,index)=>({index,...signal}))},
    schema:{type:'object',required:['order'],properties:{order:{type:'array',items:{type:'integer'}}}}
   }) as {order?:unknown}|null;
   const order=answer?.order;
   check(Array.isArray(order)&&order.length>0&&order.length<=tasks.length&&new Set(order).size===order.length&&order.every(n=>Number.isInteger(n)&&n>=0&&n<tasks.length),'Gemini returned an invalid study plan.');
   tx(()=>{
    if(!get("SELECT 1 FROM ops_student_plans WHERE id=? AND school=? AND status='requested'",plan.id,plan.school))return;
    check(plan.evidence===JSON.stringify(planEvidence(plan.school,plan.student,plan.kind)),'Academic records changed. Request a fresh plan.',409);
    proposeLocalStudyPlan(plan,order.map(index=>tasks[index]),config.reasoner!.name);
    run("INSERT OR REPLACE INTO ops_local_study_runs VALUES (?,?,NULL,'completed',NULL,?)",plan.id,Number(plan.attempts)+1,now());
   });
  }catch(error){
   tx(()=>{
    if(!get("SELECT 1 FROM ops_student_plans WHERE id=? AND school=? AND status='requested'",plan.id,plan.school))return;
    const attempts=Number(plan.attempts)+1;
    const terminal=attempts>=3||error instanceof OpsError;
    const next=terminal?null:new Date(Date.now()+attempts*60000).toISOString();
    run('INSERT OR REPLACE INTO ops_local_study_runs VALUES (?,?,?,?,?,?)',plan.id,attempts,next,terminal?'failed':'retrying',error instanceof OpsError?error.message:geminiFailure(error),now());
    if(terminal){
     run("UPDATE ops_student_plans SET status='failed',summary=?,updated=? WHERE id=?",'Study planning could not complete. Request a new plan after checking your records or provider status.',now(),plan.id);
     notices(plan.school,null,plan.student,'study-plan-failed',plan.id,'Study planning could not complete. You can request a new plan.');
     ev({id:plan.student,school:plan.school,role:'student'},'STUDENT_PLAN_FAILED',plan.id);
    }
   });
  }finally{studyBusy=false;}
 }
 function reviewPlan(a:Actor,input:Row){
  const plan=get('SELECT * FROM ops_student_plans WHERE school=? AND student=? AND id=?',a.school,a.id,clean(input.id));
  check(plan,'Plan unavailable.',404);
  const accept=input.action==='accept',status=accept?'accepted':'declined';
  check(accept||input.action==='decline','Choose accept or decline.');
  if(plan.status===status)return {status};
  check(plan.status==='proposed','Plan is not awaiting review.',409);
  if(accept){
   check(JSON.stringify(planEvidence(a.school,a.id,plan.kind))===plan.evidence,'The academic evidence changed. Request another plan.',409);
   const customTasks=Array.isArray(input.tasks)&&input.tasks.length?input.tasks.map((t:unknown)=>clean(t,200)).filter(Boolean):json(plan.tasks);
   for(const title of customTasks)run("INSERT INTO ops_study_tasks(id,school,student,title,created,completed,source) VALUES (?,?,?,?,?,NULL,?)",uuid(),a.school,a.id,title,now(),plan.kind+'-plan');
  }
  run('UPDATE ops_student_plans SET status=?,updated=? WHERE id=?',status,now(),plan.id);
  ev(a,accept?'STUDY_PLAN_ACCEPTED':'STUDY_PLAN_DECLINED',plan.id);
  return {status};
 }
 function studentView(a:Row,date:string){
  const pupil=student(a.school,a.student);check(pupil,'Enrollment is unavailable.',403);
  const daySchedule=(day:string)=>timetable(a.school,day).filter(p=>matchesClass(p,pupil)).map(p=>{
   const ov=get('SELECT original,updated FROM ops_overrides WHERE school=? AND period=? AND date=?',a.school,p.identifier,day);
   const orig=ov?json(ov.original):null,upd=ov?json(ov.updated):null;
   return {id:p.identifier,subject:p.subject,start:p.start,end:p.end,room:p.room,teacher:teacher(a.school,p.teacher)?.name??null,teacherId:p.teacher,override:Boolean(ov),substituted:Boolean(orig&&orig.teacher!==p.teacher),roomChanged:Boolean(orig&&orig.room!==p.room),rescheduled:Boolean(orig&&(orig.start!==p.start||orig.end!==p.end)),mode:upd?.mode??'normal'};
  });
  const cancelledForDay=(day:string)=>{
   const wd=weekdays[new Date(day+'T12:00:00Z').getUTCDay()];
   return recurring(a.school).filter(p=>p.day===wd&&matchesClass(p,pupil)).map(p=>{
    const ov=get('SELECT updated FROM ops_overrides WHERE school=? AND period=? AND date=?',a.school,p.identifier,day);
    const upd=ov?json(ov.updated):null;
    return upd?.cancelled?{id:p.identifier,subject:p.subject,start:p.start,end:p.end,room:p.room,teacher:teacher(a.school,p.teacher)?.name??null,cancelled:true}:null;
   }).filter(Boolean);
  };
  const schedule=daySchedule(date),schoolDay=today(a.school);
  const assignments=all(`SELECT a.id,a.kind,a.title,a.instructions,a.subject,a.teacher,MAX(a.due,COALESCE((SELECT MAX(e.proposed) FROM ops_extensions e WHERE e.assignment=a.id AND e.student=r.student AND e.status='approved'),a.due)) due,a.maximum,a.attachment,s.body,s.submitted,s.score,s.feedback,v.accepted
   FROM ops_assignment_recipients r JOIN ops_assignments a ON r.assignment=a.id
   LEFT JOIN ops_submissions s ON s.assignment=r.assignment AND s.student=r.student
   LEFT JOIN ops_assignment_receipts v ON v.assignment=r.assignment AND v.student=r.student
   WHERE a.school=? AND r.student=? AND a.class=? AND a.section=? AND a.status='published' ORDER BY a.due`,a.school,pupil.identifier,pupil.class,pupil.section);
  const clock=new Intl.DateTimeFormat('en-GB',{timeZone:timezone(a.school),hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date());
  const teachers=all('SELECT DISTINCT t.identifier,t.name,t.department,p.subject FROM hub_timetable p JOIN hub_teachers t ON t.school=p.school AND t.identifier=p.teacher AND t.archived=0 WHERE p.school=? AND p.class=? AND p.section=? AND p.archived=0 ORDER BY p.subject',a.school,pupil.class,pupil.section);
  const regular=timetable(a.school,schoolDay);
  const availability=teachers.map(t=>{
   const currentSlot=regular.find(p=>p.teacher===t.identifier&&p.start<=clock&&clock<p.end);
   const meeting=get("SELECT 1 FROM ops_consultations WHERE school=? AND teacher=? AND date=? AND start<=? AND end>? AND status='confirmed'",a.school,t.identifier,schoolDay,clock,clock);
   const openConsult=get("SELECT start,end FROM ops_consultations WHERE school=? AND teacher=? AND date=? AND start<=? AND end>? AND status='open'",a.school,t.identifier,schoolDay,clock,clock);
   const activity=get("SELECT 1 FROM ops_academic_calendar WHERE school=? AND teacher=? AND date=? AND start<=? AND end>? AND status='published'",a.school,t.identifier,schoolDay,clock,clock);
   const onLeave=isUnavailable(a.school,t.identifier,schoolDay);
   const status=onLeave?'On leave':currentSlot?'Teaching a class':meeting?'In a scheduled meeting':activity?'Unavailable':openConsult?'Available during consultation ('+openConsult.start+'–'+openConsult.end+')':linked(a.school,get('SELECT * FROM hub_teachers WHERE school=? AND identifier=?',a.school,t.identifier)??{})?'Available for academic questions':'Availability unknown';
   const classroom=currentSlot&&matchesClass(currentSlot,pupil)?currentSlot.room:null;
   return {...t,status,classroom};
  });
  const own=(sql:string)=>all(sql,a.school,pupil.identifier);
  const mutedKinds=json(get('SELECT muted_kinds FROM ops_notification_preferences WHERE school=? AND student=?',a.school,pupil.identifier)?.muted_kinds??'[]');
  const fullProfile=get('SELECT identifier,name,class,section,guardian,enrolled FROM hub_students WHERE school=? AND identifier=? AND archived=0',a.school,pupil.identifier)??pupil;
  return {pupil:fullProfile,date,timezone:timezone(a.school),today:schoolDay,todaySchedule:date===schoolDay?schedule:daySchedule(schoolDay),schedule,cancelledToday:cancelledForDay(schoolDay),cancelledSchedule:cancelledForDay(date),
   assignments:assignments.map<Row>(x=>({...x,teacherName:teacher(a.school,x.teacher)?.name??x.teacher,draft:get('SELECT body FROM ops_submission_drafts WHERE assignment=? AND student=?',x.id,pupil.identifier)?.body,history:all('SELECT file,body,submitted FROM ops_submission_history WHERE assignment=? AND student=? ORDER BY id DESC',x.id,pupil.identifier)})),
   notices:inbox(a.school,null,pupil.identifier),mutedKinds,school:get('SELECT name FROM staff_schools WHERE id=?',a.school)?.name,
   subjects:all('SELECT DISTINCT p.subject,t.name,t.identifier teacherId FROM hub_timetable p JOIN hub_teachers t ON t.school=p.school AND t.identifier=p.teacher AND t.archived=0 WHERE p.school=? AND p.class=? AND p.section=? AND p.archived=0 ORDER BY p.subject',a.school,pupil.class,pupil.section),
   consultations:all("SELECT c.*,t.name FROM ops_consultations c JOIN hub_teachers t ON t.school=c.school AND t.identifier=c.teacher AND t.archived=0 WHERE c.school=? AND (c.student=? OR (c.status='open' AND c.date>=? AND EXISTS(SELECT 1 FROM hub_timetable p WHERE p.school=c.school AND p.teacher=c.teacher AND p.class=? AND p.section=? AND p.archived=0))) ORDER BY c.date,c.start",a.school,a.student,schoolDay,pupil.class,pupil.section).filter(c=>c.status!=='open'||consultationFits(c,pupil)),
   commandHistory:own('SELECT id,request,status,result,created FROM ops_student_commands WHERE school=? AND student=? ORDER BY created DESC LIMIT 12'),
   groupTasks:groupTasks({school:a.school,id:a.student,role:'student'}),
   academicCalendar:all("SELECT id,kind,title,subject,details,date,start,end,room FROM ops_academic_calendar WHERE school=? AND class=? AND section=? AND status='published' ORDER BY date,start",a.school,pupil.class,pupil.section),
   resources:all('SELECT id,title,description,kind,subject,file,created FROM ops_learning_resources WHERE school=? AND class=? AND section=? ORDER BY created DESC',a.school,pupil.class,pupil.section),
   availability,
   plannerConfigured:config.school===a.school&&Boolean(config.token),
   localPlannerConfigured:Boolean(config.reasoner),
   requests:own('SELECT id,kind,reference,subject,message,attachment,status,duration_days,end_date,created,reply,reviewer,resolved FROM ops_student_requests WHERE school=? AND student=? ORDER BY created DESC'),
   marks:own('SELECT identifier,subject,assessment,score,total,updated FROM hub_marks WHERE school=? AND student=? AND archived=0'),
   attendance:own('SELECT r.date,r.period,r.status,r.reason,p.subject FROM ops_register r LEFT JOIN hub_timetable p ON p.school=r.school AND p.identifier=r.period WHERE r.school=? AND r.student=? ORDER BY r.date DESC'),
   missed:own("SELECT r.date,r.period,p.subject FROM ops_register r LEFT JOIN hub_timetable p ON p.school=r.school AND p.identifier=r.period WHERE r.school=? AND r.student=? AND r.status='absent' ORDER BY r.date DESC"),
   recoveryProgress:own('SELECT id,date,period,subject,student_completed,teacher_verified,notes,updated FROM ops_recovery_progress WHERE school=? AND student=? ORDER BY date DESC'),
   importedAttendance:own('SELECT date,period,status FROM hub_attendance WHERE school=? AND student=? AND archived=0 ORDER BY date DESC'),
   fees:own('SELECT identifier,date,status,currency,amount FROM hub_fees WHERE school=? AND student=? AND archived=0 ORDER BY date DESC'),
   resubmissions:own('SELECT r.* FROM ops_resubmission_reviews r JOIN ops_assignments x ON x.id=r.assignment WHERE x.school=? AND r.student=? ORDER BY r.created DESC'),
   extensions:own('SELECT e.* FROM ops_extensions e JOIN ops_assignments x ON x.id=e.assignment WHERE x.school=? AND e.student=? ORDER BY e.created DESC'),
   focusHistory:own('SELECT id,mode,planned_ms,subject,topic,goal,elapsed,started,finished FROM ops_focus_sessions WHERE school=? AND student=? ORDER BY finished DESC LIMIT 30'),
   plans:own('SELECT id,kind,status,summary,tasks,evidence,created,updated FROM ops_student_plans WHERE school=? AND student=? ORDER BY created DESC').map(p=>({...p,tasks:json(p.tasks),evidence:json(p.evidence)})),
   observations:own('SELECT * FROM ops_student_observations WHERE school=? AND student=? ORDER BY created DESC').map(o=>({...o,evidence:json(o.evidence),contributing_factors:json(o.contributing_factors),learning_gaps:json(o.learning_gaps),suggested_actions:json(o.suggested_actions),recommended_materials:json(o.recommended_materials)})),
   tasks:own('SELECT t.id,t.title,t.subject,t.topic,t.exam_id,t.priority,t.duration_minutes,t.source,t.completed,d.date,d.start,d.end FROM ops_study_tasks t LEFT JOIN ops_study_dates d ON t.id=d.task WHERE t.school=? AND t.student=? ORDER BY t.created DESC'),
   reminders:own('SELECT id,title,notes,date,time,kind,completed,created FROM ops_personal_reminders WHERE school=? AND student=? ORDER BY date,time'),
   documents:all("SELECT id,name,mime,created FROM ops_files WHERE school=? AND owner=? ORDER BY created DESC LIMIT 50",a.school,'student:'+pupil.identifier),
   questions:own('SELECT q.id,q.assignment,COALESCE(q.subject,x.subject) subject,q.question,q.reply,q.follow_up,q.status,q.attachment,q.created,q.answered,t.name teacherName,COALESCE(x.title,q.subject,\'Academic question\') title FROM ops_academic_questions q LEFT JOIN ops_assignments x ON x.id=q.assignment LEFT JOIN hub_teachers t ON t.school=q.school AND t.identifier=q.teacher AND t.archived=0 WHERE q.school=? AND q.student=? ORDER BY q.created DESC'),
   timer:get('SELECT elapsed,started,status,mode,planned_ms,break_ms,subject,topic,task_id,exam_id,goal,paused_at FROM ops_study_clock WHERE school=? AND student=?',a.school,pupil.identifier)??{elapsed:0,started:null,status:'idle',mode:'focus',planned_ms:1500000,break_ms:300000,subject:null,topic:null,task_id:null,exam_id:null,goal:null,paused_at:null}};
 }
 function studentCommand(a:Actor,input:Row){
  const request=clean(input.request,2400);
  const schedule=/^(?:schedule|reschedule) (?:task )?(.+) on (\d{4}-\d\d-\d\d) (\d\d:\d\d)\s*[-–]\s*(\d\d:\d\d)$/i.exec(request);
  if(schedule){
   const [,title,date,start,end]=schedule,p=student(a.school,a.id);
   check(p&&validDate(date)&&date>=today(a.school)&&validTime(start)&&validTime(end)&&start<end,'Choose a valid upcoming study time.');
   const matching=all('SELECT id FROM ops_study_tasks WHERE school=? AND student=? AND (id=? OR lower(title)=lower(?)) AND completed IS NULL',a.school,a.id,title,title);
   check(matching.length===1,'Choose one open study task.');
   const id=matching[0].id;
   check(!timetable(a.school,date).some(c=>matchesClass(c,p)&&c.start<end&&c.end>start)&&
    !get("SELECT 1 FROM ops_academic_calendar WHERE school=? AND class=? AND section=? AND date=? AND start<? AND end>? AND status='published'",a.school,p.class,p.section,date,end,start)&&
    !get("SELECT 1 FROM ops_consultations WHERE school=? AND student=? AND date=? AND start<? AND end>? AND status='confirmed'",a.school,a.id,date,end,start)&&
    !get('SELECT 1 FROM ops_study_dates d JOIN ops_study_tasks t ON t.id=d.task WHERE t.school=? AND t.student=? AND t.completed IS NULL AND t.id<>? AND d.date=? AND d.start<? AND d.end>?',a.school,a.id,id,date,end,start),'This time overlaps an existing commitment.',409);
   run('INSERT OR REPLACE INTO ops_study_dates VALUES (?,?,?,?,?)',id,date,start,end,now());
   return {page:'Study Planner',message:'Study time saved to your calendar.'};
  }
  const report=/^(report absence|query fee|query mark|correct attendance)\s+(.+?):\s*(.+)$/is.exec(request);
  if(report){
   const [,verb,reference,note]=report,kind=verb.toLowerCase(),ref=reference.trim(),message=clean(note,1800);
   check(message,'Enter a question or explanation.');
   if(kind==='report absence')check(validDate(ref),'Use the date YYYY-MM-DD.');
   else if(kind==='correct attendance'){
    const [date,...period]=ref.split(' ');
    check(get('SELECT 1 FROM ops_register WHERE school=? AND student=? AND date=? AND period=? UNION SELECT 1 FROM hub_attendance WHERE school=? AND student=? AND date=? AND period=? AND archived=0',a.school,a.id,date,period.join(' '),a.school,a.id,date,period.join(' ')),'Attendance record unavailable.',404);
   }else{
    const table=kind==='query fee'?'hub_fees':'hub_marks';
    check(get('SELECT 1 FROM '+table+' WHERE school=? AND student=? AND identifier=? AND archived=0',a.school,a.id,ref),'Record unavailable.',404);
   }
   const duplicate=get('SELECT id FROM ops_student_requests WHERE school=? AND student=? AND kind=? AND reference=? AND message=? AND resolved IS NULL',a.school,a.id,kind,ref,message);
   if(!duplicate){
    const id=uuid();
    run('INSERT INTO ops_student_requests(id,school,student,kind,reference,message,created) VALUES (?,?,?,?,?,?,?)',id,a.school,a.id,kind,ref,message,now());
    principalNotice(a.school,'student-request',id,'A student record request needs review.');
    ev(a,kind==='report absence'?'STUDENT_ABSENCE_REPORTED':'STUDENT_RECORD_QUERY',id);
   }
   return {page:'Teachers & Requests',message:'Delivered to the principal for review.'};
  }
  const plan=/^(?:request|create|prepare)(?: my| a)? (performance|recovery|revision) plan[.!]?$/i.exec(request);
  if(plan)return requestPlan(a,plan[1].toLowerCase());
  const timer=/^(start|pause|resume|reset|finish)(?: my| the)? (?:study )?timer[.!]?$/i.exec(request);
  if(timer){
   const cmd=timer[1].toLowerCase(), old=get('SELECT * FROM ops_study_clock WHERE school=? AND student=?',a.school,a.id);
   const stamp=Date.now(), elapsed=(old?.elapsed??0)+(old?.started?Math.max(0,stamp-old.started):0);
   if(cmd==='resume')check(old?.status==='paused','Pause a running timer before resuming it.');
   if(cmd==='pause'||cmd==='finish')check(old?.status==='running'||cmd==='finish'&&old?.status==='paused','Start the timer first.');
   const running=cmd==='start'||cmd==='resume';
   if(cmd==='start'&&old?.status==='running')return {page:'Study Planner',message:'Timer is running.'};
   run('INSERT OR REPLACE INTO ops_study_clock(school,student,elapsed,started,status,mode,planned_ms,break_ms,subject,topic,task_id,exam_id,goal,paused_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',a.school,a.id,['reset','start'].includes(cmd)?0:elapsed,running?stamp:null,running?'running':cmd==='reset'?'idle':cmd==='finish'?'completed':'paused',old?.mode??'focus',old?.planned_ms??1500000,old?.break_ms??300000,old?.subject??null,old?.topic??null,old?.task_id??null,old?.exam_id??null,old?.goal??null,cmd==='pause'?stamp:null);
   if(cmd==='finish')run('INSERT INTO ops_focus_sessions(id,school,student,elapsed,finished,mode,planned_ms,subject,topic,task_id,exam_id,goal) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',uuid(),a.school,a.id,elapsed,now(),old?.mode??'focus',old?.planned_ms??1500000,old?.subject??null,old?.topic??null,old?.task_id??null,old?.exam_id??null,old?.goal??null);
   if(cmd==='finish'||cmd==='start')ev(a,cmd==='finish'?'STUDY_SESSION_COMPLETED':'STUDY_SESSION_STARTED',uuid());
   return {page:'Study Planner',message:'Study timer updated.'};
  }
  const task=/^(add|complete)(?: a| my)? (?:study )?task\s*:\s*(.+)$/is.exec(request);
  if(task){
   const title=clean(task[2],200);
   if(task[1].toLowerCase()==='add')run('INSERT INTO ops_study_tasks(id,school,student,title,created,completed) VALUES (?,?,?,?,?,NULL)',uuid(),a.school,a.id,title,now());
   else{
    const rows=all('SELECT id FROM ops_study_tasks WHERE school=? AND student=? AND (id=? OR lower(title)=lower(?)) AND completed IS NULL',a.school,a.id,title,title);
    check(rows.length===1,'Use the exact title of one open task.');
    run('UPDATE ops_study_tasks SET completed=? WHERE id=?',now(),rows[0].id);
   }
   return {page:'Study Planner',message:'Study task saved.'};
  }
  const ask=/^ask about (.+?):\s*(.+)$/is.exec(request);
  if(ask){
   const rows=studentView({school:a.school,student:a.id},today(a.school)).assignments.filter(x=>x.title.toLowerCase()===ask[1].trim().toLowerCase()||x.id===ask[1].trim());
   check(rows.length===1,'Use the title or identifier of one published assignment assigned to you.');
   const x=rows[0],target=get('SELECT teacher,subject FROM ops_assignments WHERE id=? AND school=?',x.id,a.school);
   const t=target&&teacher(a.school,target.teacher);
   check(t&&linked(a.school,t),'This teacher is not available for assignment questions.');
   const id=uuid();
   run("INSERT INTO ops_academic_questions(id,school,student,teacher,assignment,subject,question,created,reply,answered,status) VALUES (?,?,?,?,?,?,?,?,NULL,NULL,'open')",id,a.school,a.id,t.identifier,x.id,target.subject,clean(ask[2],1800),now());
   notices(a.school,t.member,null,'academic-question',id,'A student asked a question about '+x.title+'.');
   ev(a,'ACADEMIC_QUESTION_SUBMITTED',id,{assignment:x.id});
   return {page:'Teachers & Requests',message:'Question delivered to your assignment teacher.'};
  }
  const destinations:Record<string,string>={schedule:'My Schedule',assignments:'My Work',marks:'My Progress',attendance:'My Progress',fees:'My Records',subjects:'My Learning',questions:'Teachers & Requests',tasks:'Study Planner'};
  const key=request.toLowerCase().replace(/^(show|open)( me)?( my)? /,'').replace(/[.!?]$/,'');
  if(!Object.hasOwn(destinations,key)){
   check(request,'Enter a request.');
   const external=config.school===a.school&&Boolean(config.token);
   check(external||config.reasoner,'Free-form planning needs a configured Gemini provider. Direct commands such as “Show my assignments” and “Start study timer” are available.');
   throttle('student-command:'+a.school+':'+a.id);
   const existing=get("SELECT id FROM ops_student_commands WHERE school=? AND student=? AND request=? AND status='queued'",a.school,a.id,request);
   if(!existing){
    const id=uuid();
    run("INSERT INTO ops_student_commands(id,school,student,request,status,created) VALUES (?,?,?,?,'queued',?)",id,a.school,a.id,request,now());
    ev(a,'STUDENT_COMMAND_REQUESTED',id);
   }
   return {page:'Study Planner',message:external?'Queued for the external planner.':'Queued for the local study planner. Check your notifications for the result.'};
  }
  return {page:destinations[key],message:'Opened '+destinations[key]+'.'};
 }
 const studyVocabulary=new Set('absent absence absences assessment assignment assignments catch class classes continue deadlines exam exams finish focus grades help learn marks missed pause performance plan prepare quiz recovery results resume revision revise schedule scores session start stop study test timer upcoming'.split(' '));
 const timerIntents:Record<string,{command:string;verbs:string[]}>={
  'start-timer':{command:'Start study timer',verbs:['start']},
  'pause-timer':{command:'Pause study timer',verbs:['pause']},
  'resume-timer':{command:'Resume study timer',verbs:['resume','continue']},
  'finish-timer':{command:'Finish study timer',verbs:['finish','stop']}
 };
 let commandBusy=false;
 async function stepStudentCommands(){
  if(commandBusy||!config.reasoner)return;
  const command=get(`SELECT c.*,COALESCE(r.attempts,0) attempts FROM ops_student_commands c
   LEFT JOIN ops_student_command_retries r ON r.command=c.id
   WHERE c.status='queued' AND c.school<>? AND (r.next_at IS NULL OR r.next_at<=?) ORDER BY c.created,c.id LIMIT 1`,config.token?config.school??'':'',now());
  if(!command)return;
  commandBusy=true;
  const owner={school:command.school,id:command.student,role:'student'};
  try{
   const keywords=String(command.request).toLowerCase().match(/[a-z]+/g)?.filter(word=>studyVocabulary.has(word)).slice(0,25)??[];
   check(keywords.length,'Try asking for a revision, performance or missed-class recovery plan.');
   const answer=await config.reasoner.generate({
    instructions:'Classify the requested academic action. Choose revision for upcoming deadlines, performance for grades, or recovery for missed classes. Select a timer action only for an explicit timer or focus request with the matching verb. Choose unsupported for unclear requests.',
    context:{keywords},schema:{type:'object',required:['kind'],properties:{kind:{type:'string',enum:['revision','performance','recovery',...Object.keys(timerIntents),'unsupported']}}}
   }) as {kind?:unknown}|null;
   const kind=answer?.kind;
   check(typeof kind==='string','The planner returned no action.');
   const timer=Object.hasOwn(timerIntents,kind)?timerIntents[kind]:undefined;
   if(timer)check(keywords.some((word:string)=>['timer','focus'].includes(word))&&timer.verbs.some(word=>keywords.includes(word)),'Specify the timer action you want.');
   else check(['revision','performance','recovery'].includes(kind),'Try asking for a revision, performance or missed-class recovery plan.');
   tx(()=>{
    if(!get("SELECT 1 FROM ops_student_commands WHERE school=? AND id=? AND status='queued'",owner.school,command.id))return;
    check(student(owner.school,owner.id),'Enrollment unavailable.',403);
    const result=timer?studentCommand(owner,{request:timer.command}):requestPlan(owner,kind);
    run("UPDATE ops_student_commands SET status='completed',actions=?,result=?,finished=? WHERE id=?",JSON.stringify([timer?{tool:kind}:{tool:'request-plan',kind}]),result.message,now(),command.id);
    run('DELETE FROM ops_student_command_retries WHERE command=?',command.id);
    notices(owner.school,null,owner.id,'command-completed',command.id,result.message);
    ev(owner,'STUDENT_COMMAND_COMPLETED',command.id);
   });
  }catch(error){
   tx(()=>{
    const message=error instanceof OpsError?error.message:geminiFailure(error);
    if(error instanceof GeminiError&&error.retryable&&command.attempts<2&&get("SELECT 1 FROM ops_student_commands WHERE id=? AND status='queued'",command.id)){
     const attempts=Number(command.attempts)+1;
     run('INSERT OR REPLACE INTO ops_student_command_retries VALUES (?,?,?,?)',command.id,attempts,new Date(Date.now()+attempts*60000).toISOString(),message);
     return;
    }
    const updated=run("UPDATE ops_student_commands SET status='failed',result=?,finished=? WHERE id=? AND status='queued'",message,now(),command.id);
    if(!updated.changes)return;
    notices(owner.school,null,owner.id,'command-completed',command.id,message);
    ev(owner,'STUDENT_COMMAND_FAILED',command.id);
   });
  }finally{commandBusy=false;}
 }
 function readNotice(a:Actor,studentId:string|null,input:Row){
  const updated=run('UPDATE ops_inbox SET seen=? WHERE id=? AND school=? AND member IS ? AND student IS ? AND seen IS NULL',now(),clean(input.id),a.school,studentId?null:a.id,studentId);
  if(updated.changes)ev(a,'NOTIFICATION_ACKNOWLEDGED',clean(input.id));return {ok:true};
 }
 function visibleFile(a:Actor|undefined,studentAccount:Row|undefined,key:string,agent=false):Row{
  const file=get('SELECT * FROM ops_files WHERE id=?',key);
  const school=a?.school??studentAccount?.school;
  check(file&&school===file.school,'File unavailable.',404);
  const leave=get('SELECT * FROM ops_leave WHERE school=? AND file=?',school,file.id);
  const assignment=get('SELECT * FROM ops_assignments WHERE school=? AND attachment=?',school,file.id);
  const answer=get('SELECT x.*,h.student FROM ops_submission_history h JOIN ops_assignments x ON x.id=h.assignment WHERE h.file=? AND x.school=?',key,school);
  const shared=get('SELECT f.task FROM ops_group_files f WHERE f.file=?',key);
  const qFile=get('SELECT student,teacher FROM ops_academic_questions WHERE school=? AND attachment=?',school,key);
  const reqFile=get('SELECT student FROM ops_student_requests WHERE school=? AND attachment=?',school,key);
  const consultFile=get('SELECT student,teacher FROM ops_consultations WHERE school=? AND attachment=?',school,key);
  if(shared){
   const actor=studentAccount?{id:studentAccount.student,school,role:'student'}:a;
   check(!agent&&actor&&['teacher','student'].includes(actor.role)&&groupTasks(actor).some(g=>g.id===shared.task&&g.files.some(f=>f.file===key)),'File unavailable.',404);
  }else if(answer){
   const current=a?.role==='teacher'?self(a):null;
   check(!agent&&(studentAccount?studentAccount.student===answer.student:current&&a&&current.identifier===answer.teacher&&permitted(a,current,answer)),'File unavailable.',404);
  }else if(agent)check(leave,'Agents may only retrieve original leave letters.',403);
  else if(studentAccount){
   const pupil=student(school,studentAccount.student);
   const resource=get('SELECT class,section FROM ops_learning_resources WHERE school=? AND file=?',school,key);
   const ownDoc=file.owner==='student:'+studentAccount.student;
   check(pupil&&(ownDoc||qFile?.student===pupil.identifier||reqFile?.student===pupil.identifier||consultFile?.student===pupil.identifier||resource&&matchesClass(pupil,resource)||assignment?.status==='published'&&matchesClass(pupil,assignment)&&get('SELECT 1 FROM ops_assignment_recipients WHERE assignment=? AND student=?',assignment.id,pupil.identifier)),'File unavailable.',404);
  }else{
   const current=a?.role==='teacher'?self(a):null;
   check(a&&(a.role==='principal'||file.owner===a.id||current&&qFile?.teacher===current.identifier||current&&consultFile?.teacher===current.identifier),'File unavailable.',404);
  }
  let data=file.body;
  if(file.staff_attachment){
   let signer=a;
   if(agent||studentAccount){const member=get("SELECT id,school,role FROM staff_members WHERE id=? AND school=? AND status='active'",file.owner,file.school);signer=member as Actor|undefined;}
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
   if(route==='student-command'){
    const command=get('SELECT id,student,request,status,result FROM ops_student_commands WHERE school=? AND id=?',s,clean(url.searchParams.get('id')));
    check(command,'Student request unavailable.',404);
    const scope=studentView({school:s,student:command.student},date);
    return send(200,{id:command.id,request:command.request,status:command.status,result:command.result,assignments:scope.assignments.map(x=>({title:x.title,subject:x.subject,due:x.due})),tools:['add-task','complete-task','start-timer','pause-timer','resume-timer','finish-timer','request-plan']});
   }
   if(route==='student-plan'){
    const plan=get('SELECT id,kind,status,evidence FROM ops_student_plans WHERE school=? AND id=?',s,clean(url.searchParams.get('id')));
    check(plan,'Plan unavailable.',404);return send(200,{...plan,evidence:json(plan.evidence)});
   }
   if(route==='events'){
    const after=Number(url.searchParams.get('after')??'0');
    check(Number.isSafeInteger(after)&&after>=0,'Invalid event cursor.');
    const rows=all('SELECT * FROM ops_events WHERE school=? AND seq>? AND acked IS NULL ORDER BY seq LIMIT 100',s,after);
    return send(200,{events:rows.map(row=>({...row,payload:json(row.payload),correlationId:row.workflow,workflowId:row.workflow,status:'pending'})),cursor:rows.at(-1)?.seq??after});
   }
   if(route==='academic-commitment'){
    const trigger=get("SELECT id,entity,workflow FROM ops_events WHERE school=? AND id=? AND type='ASSIGNMENT_PUBLISHED'",s,clean(url.searchParams.get('event')));
    check(trigger,'Assignment publication event unavailable.',404);
    const assignment=get("SELECT id,class,section,subject,teacher,due,status,updated FROM ops_assignments WHERE school=? AND id=?",s,trigger.entity);
    check(assignment,'Assignment unavailable.',404);
    const recipientCount=assignment.status==='published'?get('SELECT COUNT(*) count FROM ops_assignment_recipients WHERE assignment=?',assignment.id)?.count:0;
    return send(200,{event:trigger.id,workflow:trigger.workflow,assignment,recipientCount});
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
   if(route==='student-context'){
    const sid=clean(url.searchParams.get('student'));
    const pupil=student(s,sid);check(pupil,'Student enrollment unavailable.',404);
    const scope=studentView({school:s,student:sid},date);
    const policies=json(get('SELECT settings FROM hub_profile WHERE school=?',s)?.settings??'{}').policies??null;
    const includeFees=url.searchParams.get('includeFees')==='1';
    return send(200,{
     date,timezone:scope.timezone,student:scope.pupil,
     subjects:scope.subjects,teachers:scope.availability,
     consultations:scope.consultations.filter(c=>c.status==='open'||c.student===sid),
     effectiveTimetable:scope.schedule,cancelledTimetable:scope.cancelledSchedule,
     academicCalendar:scope.academicCalendar,
     resources:scope.resources,
     attendance:scope.attendance,importedAttendance:scope.importedAttendance,missed:scope.missed,recoveryProgress:scope.recoveryProgress,
     marks:scope.marks,
     assignments:scope.assignments.map(x=>({id:x.id,kind:x.kind,title:x.title,subject:x.subject,teacher:x.teacher,due:x.due,maximum:x.maximum,accepted:Boolean(x.accepted),submitted:x.submitted,score:x.score,feedback:x.feedback})),
     groupTasks:scope.groupTasks.map(g=>({id:g.id,title:g.title,assignment:g.assignment,activity:g.activity,owner:g.owner,members:g.members,offers:g.offers})),
     requests:scope.requests.map(r=>({id:r.id,kind:r.kind,reference:r.reference,subject:r.subject,status:r.status,created:r.created,resolved:r.resolved})),
     questions:scope.questions.map(q=>({id:q.id,assignment:q.assignment,subject:q.subject,status:q.status,created:q.created,answered:q.answered})),
     studyProgress:{openTasks:scope.tasks.filter(t=>!t.completed).length,completedTasks:scope.tasks.filter(t=>t.completed).length,sessionsCompleted:scope.focusHistory.length},
     policies,
     ...(includeFees?{fees:scope.fees}:{})
    });
   }
   if(route==='absence-impact'){
    const sid=clean(url.searchParams.get('student'));
    const pupil=student(s,sid);check(pupil,'Student enrollment unavailable.',404);
    const scope=studentView({school:s,student:sid},date);
    return send(200,{
     date,student:pupil,
     classesOnDate:scope.schedule,
     missedLessons:all("SELECT period,kind,note,created FROM ops_progress WHERE school=? AND date=? AND (student=? OR student IS NULL)",s,date,sid),
     upcomingAssignments:scope.assignments.filter(x=>!x.submitted&&x.due>=date),
     academicActivities:scope.academicCalendar.filter(c=>c.date>=date),
     groupResponsibilities:scope.groupTasks.filter(g=>g.owner===sid).map(g=>({id:g.id,title:g.title,activity:g.activity,eligibleRecipients:g.members.filter((m:Row)=>m.identifier!==sid)})),
     confirmedMeetings:scope.consultations.filter(c=>c.student===sid&&c.status==='confirmed'&&c.date>=date)
    });
   }
   if(route==='student-execution'){
    const exec=get('SELECT * FROM ops_agent_executions WHERE school=? AND id=?',s,clean(url.searchParams.get('id')));
    check(exec,'Execution record unavailable.',404);
    return send(200,{...exec,payload:json(exec.payload),outcome:json(exec.outcome)});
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
   if(route==='student-command'){
    const cmd=get('SELECT * FROM ops_student_commands WHERE school=? AND id=?',s,clean(input.id));
    check(cmd,'Request unavailable.',404);
    if(input.status==='failed'){
     check(cmd.status==='queued'||cmd.status==='failed','Request already closed.',409);
     const reason=clean(input.reason,300);check(reason,'Include a failure description.');
     run("UPDATE ops_student_commands SET status='failed',result=?,finished=? WHERE id=?",reason,now(),cmd.id);
     if(cmd.status==='queued')ev(a,'STUDENT_COMMAND_FAILED',cmd.id);return {status:'failed'};
    }
    const actions=input.actions;
    check(Array.isArray(actions)&&actions.length>0&&actions.length<=12,'Supply between one and twelve actions.');
    const packed=JSON.stringify(actions);
    if(cmd.status==='completed'){check(cmd.actions===packed,'Command already executed.',409);return {status:cmd.status,result:cmd.result};}
    check(cmd.status==='queued','Request already closed.',409);
    check(student(s,cmd.student),'Enrollment unavailable.',403);
    const owner={school:s,id:cmd.student,role:'student'};
    const results=[];
    for(const step of actions){
     check(step&&typeof step==='object','Invalid action.');
     if(step.tool==='request-plan'){results.push(requestPlan(owner,clean(step.kind)).message);continue;}
     if(step.tool==='add-task'||step.tool==='complete-task'){
      const title=clean(step.title,200);check(title,'Study task needs a title.');
      results.push(studentCommand(owner,{request:(step.tool==='add-task'?'Add':'Complete')+' task: '+title}).message);continue;
     }
     check(['start-timer','pause-timer','resume-timer','finish-timer'].includes(step.tool),'Unsupported student tool.',403);
     results.push(studentCommand(owner,{request:step.tool.replace('-',' study ')}).message);
    }
    const result=results.join(' ');
    run("UPDATE ops_student_commands SET status='completed',actions=?,result=?,finished=? WHERE id=?",packed,result,now(),cmd.id);
    notices(s,null,cmd.student,'command-completed',cmd.id,'Your study request is complete.');
    ev(a,'STUDENT_COMMAND_COMPLETED',cmd.id);return {status:'completed',result};
   }
   if(route==='student-plan'){
    const plan=get('SELECT * FROM ops_student_plans WHERE school=? AND id=?',s,clean(input.id));
    check(plan,'Plan unavailable.',404);
    const summary=clean(input.summary,1500),tasks=input.tasks;
    check(summary&&Array.isArray(tasks)&&tasks.length>0&&tasks.length<=12&&tasks.every(t=>typeof t==='string'&&t.trim()&&t.length<=200),'Supply a summary and 1 to 12 personal study tasks.');
    const packed=JSON.stringify(tasks.map(t=>t.trim()));
    if(plan.summary===summary&&plan.tasks===packed)return {status:plan.status};
    check(plan.status==='requested'&&plan.evidence===JSON.stringify(planEvidence(s,plan.student,plan.kind)),'The plan is stale or already answered.',409);
    run("UPDATE ops_student_plans SET summary=?,tasks=?,status='proposed',updated=? WHERE id=?",summary,packed,now(),plan.id);
    notices(s,null,plan.student,'study-plan',plan.id,'A study plan is ready for review.');
    ev(a,'STUDY_PLAN_PROPOSED',plan.id);return {status:'proposed'};
   }
   if(route==='plan-from-event'){
    const event=get('SELECT id,type,entity,payload FROM ops_events WHERE id=? AND school=?',clean(input.event),s);
    check(event,'Event unavailable.',404);
    const data=json(event.payload),pupil=student(s,clean(input.student));
    check(pupil,'Enrollment unavailable.',404);
    const prior=get('SELECT plan FROM ops_plan_triggers WHERE event=? AND student=?',event.id,pupil.identifier);
    if(prior)return {id:prior.plan};
    let kind='';
    if(event.type==='ASSIGNMENT_GRADED'&&data.student===pupil.identifier)kind='performance';
    if(event.type==='STUDENT_ABSENT'&&data.student===pupil.identifier&&get("SELECT 1 FROM ops_register WHERE school=? AND student=? AND date=? AND period=? AND status='absent'",s,pupil.identifier,data.date,event.entity))kind='recovery';
    if(['EXAMINATION_SCHEDULED','EXAMINATION_RESCHEDULED'].includes(event.type)&&get("SELECT 1 FROM ops_academic_calendar WHERE school=? AND id=? AND class=? AND section=? AND status='published'",s,event.entity,pupil.class,pupil.section))kind='revision';
    check(kind,'This event does not authorize a plan for that student.',403);
    const result=requestPlan({school:s,id:pupil.identifier,role:'student'},kind);
    run('INSERT INTO ops_plan_triggers VALUES (?,?,?)',event.id,pupil.identifier,result.id);
    return {id:result.id};
   }
   if(route==='student-observation'){
    const sid=clean(input.student),subject=clean(input.subject,100),observedChange=clean(input.observedChange,600);
    const pupil=student(s,sid);check(pupil&&subject&&observedChange,'Valid student, subject, and observedChange are required.');
    const evidence=Array.isArray(input.evidence)?input.evidence:[];
    check(evidence.length>0,'Observations must include supporting academic evidence.');
    const id=clean(input.id,100)||uuid(),stamp=now();
    const factors=JSON.stringify(Array.isArray(input.contributingFactors)?input.contributingFactors:[]);
    const gaps=JSON.stringify(Array.isArray(input.learningGaps)?input.learningGaps:[]);
    const actions=JSON.stringify(Array.isArray(input.suggestedActions)?input.suggestedActions:[]);
    const materials=JSON.stringify(Array.isArray(input.recommendedMaterials)?input.recommendedMaterials:[]);
    const limitations=clean(input.evidenceLimitations,600)||'Based on currently recorded school assessments and attendance.';
    run("INSERT OR REPLACE INTO ops_student_observations VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'new',?,?)",id,s,sid,subject,clean(input.assessment,150)||null,observedChange,JSON.stringify(evidence),factors,limitations,gaps,actions,materials,stamp,stamp);
    notices(s,null,sid,'performance-observation',id,'A new academic performance observation is available in My Progress.');
    ev(a,'ACADEMIC_OBSERVATION_RECEIVED',id,{student:sid,subject});
    return {id,status:'new'};
   }
   if(route==='student-notification'){
    const sid=clean(input.student),kind=clean(input.kind,60),entity=clean(input.entity,120)||uuid(),bodyText=clean(input.body,500);
    check(student(s,sid)&&kind&&bodyText,'Valid student, kind, and body are required.');
    const allowedKinds=['schedule-update','activity-rescheduled','activity-cancelled','study-plan','performance-observation','study-reminder','fee-update','group-offer','academic-support'];
    check(allowedKinds.includes(kind),'Unsupported notification kind.',403);
    notices(s,null,sid,kind,entity,bodyText);
    return {ok:true,entity};
   }
   if(route==='student-execution'){
    const sid=clean(input.student),op=clean(input.operation,60),execId=clean(input.id,100)||uuid();
    const prior=get('SELECT * FROM ops_agent_executions WHERE school=? AND id=?',s,execId);
    if(prior)return {id:prior.id,status:prior.status,outcome:json(prior.outcome),replayed:true};
    const pupil=student(s,sid);check(pupil,'Student enrollment unavailable.',404);
    const owner:Actor={school:s,id:sid,role:'student'};
    let outcome:Row={};
    if(op==='create-study-plan'){
     const kind=clean(input.kind,30),summary=clean(input.summary,1500),tasks=input.tasks;
     check(['performance','recovery','revision'].includes(kind)&&summary&&Array.isArray(tasks)&&tasks.length>0&&tasks.length<=12,'Valid kind, summary, and 1-12 tasks required.');
     const evidence=planEvidence(s,sid,kind);
     const planId=uuid(),stamp=now();
     run("INSERT INTO ops_student_plans VALUES (?,?,?,?,?,?,?, ?,?,?)",planId,s,sid,kind,'proposed',JSON.stringify(evidence),summary,JSON.stringify(tasks.map((t:unknown)=>clean(t,200)).filter(Boolean)),stamp,stamp);
     notices(s,null,sid,'study-plan',planId,'A new '+kind+' plan is ready for your review.');
     ev(a,'STUDY_PLAN_PROPOSED',planId,{student:sid,kind});
     outcome={planId,status:'proposed'};
    }else if(op==='add-study-tasks'){
     const tasks=input.tasks;check(Array.isArray(tasks)&&tasks.length>0&&tasks.length<=12,'Supply 1-12 tasks.');
     const created:string[]=[];
     for(const item of tasks){
      const title=typeof item==='string'?clean(item,200):clean(item?.title,200);check(title,'Task title required.');
      const tid=uuid();
      run("INSERT INTO ops_study_tasks(id,school,student,title,subject,topic,exam_id,priority,duration_minutes,source,created,completed) VALUES (?,?,?,?,?,?,?,?,?,?,?,NULL)",tid,s,sid,title,clean(item?.subject,100)||null,clean(item?.topic,120)||null,clean(item?.examId,100)||null,clean(item?.priority,20)||'normal',Number(item?.durationMinutes)||30,'agent-proposal',now());
      created.push(tid);
     }
     outcome={taskIds:created};
    }else if(op==='propose-task-transfer'){
     const taskId=clean(input.task),recipient=clean(input.recipient),reason=clean(input.reason,1200);
     outcome=groupAction(owner,{action:'offer',task:taskId,recipient,reason,portion:input.portion,estimatedHours:input.estimatedHours,deadline:input.deadline});
    }else if(op==='propose-appointment'){
     outcome=consultationAction(owner,{action:'propose',teacher:input.teacher,date:input.date,start:input.start,end:input.end,reason:input.reason,subject:input.subject,activity:input.activity});
    }else{
     throw new OpsError(400,'Unsupported agent execution operation.');
    }
    run("INSERT INTO ops_agent_executions VALUES (?,?,?,?,?,?,?,?,?)",execId,s,sid,clean(input.proposalId,100)||null,op,JSON.stringify(input),'completed',JSON.stringify(outcome),now());
    ev(a,'AGENT_EXECUTION_RECORDED',execId,{operation:op,student:sid});
    return {id:execId,status:'completed',outcome};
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
     if(route==='status'){
      const valid=Boolean(account&&student(account.school,account.student));
      return send(200,{authenticated:valid,demoMode:Boolean(config.demo),...(config.demo?{demoAccounts:DEMO_ACCOUNTS.filter(a=>a.role==='student')}:{})});
     }
     check(account,'Sign in as a student.',401);
     if(route==='file')return download(res,visibleFile(undefined,account,url.searchParams.get('id')??''),url.searchParams.get('preview')==='1');
     if(route==='receipt'){
      const fee=get('SELECT * FROM hub_fees WHERE school=? AND student=? AND identifier=? AND archived=0',account.school,account.student,clean(url.searchParams.get('id')));
      check(fee,'Fee record unavailable.',404);
      const pupil=student(account.school,account.student)!;
      const schoolName=get('SELECT name FROM staff_schools WHERE id=?',account.school)?.name??'SchoolOS';
      const receiptText=`OFFICIAL FEE RECEIPT\nSchool: ${schoolName}\nStudent: ${pupil.name} (${pupil.identifier})\nClass: ${pupil.class}${pupil.section}\nFee Reference: ${fee.identifier}\nDate: ${fee.date}\nAmount: ${fee.currency} ${fee.amount}\nStatus: ${fee.status}\nGenerated: ${now()}\n`;
      return download(res,{name:'receipt-'+fee.identifier+'.txt',mime:'text/plain',data:Buffer.from(receiptText,'utf8')},false);
     }
     if(route==='workspace')return send(200,studentView(account,date&&validDate(date)?date:today(account.school)));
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
     const email=clean(input.email).toLowerCase()||(clean(input.student).includes('@')?clean(input.student).toLowerCase():'');
     const row=email
      ?get('SELECT * FROM ops_student_accounts WHERE lower(email)=? AND password IS NOT NULL',email)
      :get('SELECT sa.* FROM ops_student_accounts sa JOIN staff_schools s ON sa.school=s.id WHERE lower(s.name)=lower(?) AND sa.student=? AND sa.password IS NOT NULL',clean(input.school),clean(input.student));
     check(row&&passwordOK(String(input.password??''),row.password)&&student(row.school,row.student),'Student credentials are invalid.',401);
     if(account?.token)run('DELETE FROM ops_student_sessions WHERE token=?',account.token);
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
     if(route==='ack-all'){
      const stamp=now();
      run('UPDATE ops_inbox SET seen=? WHERE school=? AND student=? AND seen IS NULL',stamp,a.school,a.id);
      return {ok:true};
     }
     if(route==='notification-preferences'){
      const urgent=new Set(['schedule-update','activity-rescheduled','activity-cancelled','extension-response','group-offer','assignment-published','resubmission-response']);
      const muted=Array.isArray(input.mutedKinds)?input.mutedKinds.map((k:unknown)=>clean(k,60)).filter((k:string)=>k&&!urgent.has(k)):[];
      run('INSERT OR REPLACE INTO ops_notification_preferences VALUES (?,?,?,?)',a.school,a.id,JSON.stringify(muted),now());
      return {mutedKinds:muted};
     }
     if(route==='study-timer'){
      const action=clean(input.action,20)||'start';
      const old=get('SELECT * FROM ops_study_clock WHERE school=? AND student=?',a.school,a.id);
      const stamp=Date.now();
      const elapsed=(old?.elapsed??0)+(old?.started?Math.max(0,stamp-old.started):0);
      const mode=clean(input.mode,10)||old?.mode||'focus';
      const plannedMs=input.plannedMinutes?Math.max(60000,Math.min(180*60000,Number(input.plannedMinutes)*60000)):(old?.planned_ms??1500000);
      const breakMs=input.breakMinutes?Math.max(60000,Math.min(60*60000,Number(input.breakMinutes)*60000)):(old?.break_ms??300000);
      const subject=input.subject!==undefined?(clean(input.subject,100)||null):(old?.subject??null);
      const topic=input.topic!==undefined?(clean(input.topic,120)||null):(old?.topic??null);
      const taskId=input.taskId!==undefined?(clean(input.taskId,100)||null):(old?.task_id??null);
      const examId=input.examId!==undefined?(clean(input.examId,100)||null):(old?.exam_id??null);
      const goal=input.goal!==undefined?(clean(input.goal,200)||null):(old?.goal??null);
      if(action==='configure'){
       run('INSERT OR REPLACE INTO ops_study_clock VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',a.school,a.id,old?.elapsed??0,old?.started??null,old?.status??'idle',mode,plannedMs,breakMs,subject,topic,taskId,examId,goal,old?.paused_at??null);
       return {ok:true};
      }
      if(action==='resume')check(old?.status==='paused','Pause a running timer before resuming it.');
      if(action==='pause'||action==='complete'||action==='stop')check(old?.status==='running'||(action==='complete'||action==='stop')&&old?.status==='paused','Start the timer first.');
      if(action==='extend'){
       const addMs=Math.max(1,Math.min(60,Number(input.extendMinutes)||5))*60000;
       const nextPlanned=(old?.planned_ms??1500000)+addMs;
       run('INSERT OR REPLACE INTO ops_study_clock VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',a.school,a.id,elapsed,old?.started?stamp:null,old?.status??'idle',mode,nextPlanned,breakMs,subject,topic,taskId,examId,goal,old?.paused_at??null);
       return {ok:true,planned_ms:nextPlanned};
      }
      if(action==='skip-break'){
       run('INSERT OR REPLACE INTO ops_study_clock VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',a.school,a.id,0,null,'idle','focus',plannedMs,breakMs,subject,topic,taskId,examId,goal,null);
       return {ok:true};
      }
      const running=action==='start'||action==='resume';
      const nextElapsed=['reset','start'].includes(action)?0:elapsed;
      const nextStatus=running?'running':action==='reset'?'idle':(action==='complete'||action==='stop')?'completed':'paused';
      run('INSERT OR REPLACE INTO ops_study_clock VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',a.school,a.id,nextElapsed,running?stamp:null,nextStatus,mode,plannedMs,breakMs,subject,topic,taskId,examId,goal,action==='pause'?stamp:null);
      if((action==='complete'||action==='stop')&&elapsed>0){
       const sessionId=uuid();
       run('INSERT INTO ops_focus_sessions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',sessionId,a.school,a.id,elapsed,now(),mode,plannedMs,subject,topic,taskId,examId,goal,old?.started?new Date(old.started).toISOString():now());
       ev(a,'STUDY_SESSION_COMPLETED',sessionId,{mode,elapsed,subject});
      }else if(action==='start')ev(a,'STUDY_SESSION_STARTED',uuid(),{mode,plannedMs,subject});
      return {status:nextStatus};
     }
     if(route==='study-task'){
      const action=clean(input.action,20);
      if(action==='add'){
       const title=clean(input.title,200);check(title,'Enter a study task title.');
       const id=uuid();
       run("INSERT INTO ops_study_tasks(id,school,student,title,subject,topic,exam_id,priority,duration_minutes,source,created,completed) VALUES (?,?,?,?,?,?,?,?,?,?,?,NULL)",id,a.school,a.id,title,clean(input.subject,100)||null,clean(input.topic,120)||null,clean(input.examId,100)||null,clean(input.priority,20)||'normal',Number(input.durationMinutes)||30,'personal',now());
       if(input.date&&input.start&&input.end){
        check(validDate(input.date)&&validTime(input.start)&&validTime(input.end)&&input.start<input.end,'Choose a valid study date and time.');
        run('INSERT OR REPLACE INTO ops_study_dates VALUES (?,?,?,?,?)',id,input.date,input.start,input.end,now());
       }
       return {id};
      }
      const id=clean(input.id);
      const task=get('SELECT * FROM ops_study_tasks WHERE school=? AND student=? AND id=?',a.school,a.id,id);
      check(task,'Study task unavailable.',404);
      if(action==='complete'){run('UPDATE ops_study_tasks SET completed=? WHERE id=?',now(),id);return {ok:true};}
      if(action==='reopen'){run('UPDATE ops_study_tasks SET completed=NULL WHERE id=?',id);return {ok:true};}
      if(action==='delete'){run('DELETE FROM ops_study_dates WHERE task=?',id);run('DELETE FROM ops_study_tasks WHERE id=?',id);return {ok:true};}
      if(action==='schedule'){
       const date=clean(input.date),start=clean(input.start),end=clean(input.end),p=student(a.school,a.id)!;
       check(validDate(date)&&validTime(start)&&validTime(end)&&start<end,'Choose a valid date and time.');
       check(!timetable(a.school,date).some(c=>matchesClass(c,p)&&c.start<end&&c.end>start)&&
        !get("SELECT 1 FROM ops_academic_calendar WHERE school=? AND class=? AND section=? AND date=? AND start<? AND end>? AND status='published'",a.school,p.class,p.section,date,end,start)&&
        !get("SELECT 1 FROM ops_consultations WHERE school=? AND student=? AND date=? AND start<? AND end>? AND status='confirmed'",a.school,a.id,date,end,start),'This time overlaps an existing school commitment.',409);
       run('INSERT OR REPLACE INTO ops_study_dates VALUES (?,?,?,?,?)',id,date,start,end,now());
       return {ok:true};
      }
      throw new OpsError(400,'Unsupported study task action.');
     }
     if(route==='reminder'){
      const action=clean(input.action,20);
      if(action==='add'){
       const title=clean(input.title,200),date=clean(input.date),time=clean(input.time,10)||null,notes=clean(input.notes,500);
       check(title&&validDate(date),'Enter a reminder title and valid date.');
       const id=uuid();
       run('INSERT INTO ops_personal_reminders VALUES (?,?,?,?,?,?,?,?,NULL,?)',id,a.school,a.id,title,notes,date,time,clean(input.kind,30)||'reminder',now());
       return {id};
      }
      const id=clean(input.id);
      const rem=get('SELECT * FROM ops_personal_reminders WHERE school=? AND student=? AND id=?',a.school,a.id,id);
      check(rem,'Reminder unavailable.',404);
      if(action==='complete'){run('UPDATE ops_personal_reminders SET completed=? WHERE id=?',rem.completed?null:now(),id);return {ok:true};}
      if(action==='delete'){run('DELETE FROM ops_personal_reminders WHERE id=?',id);return {ok:true};}
      throw new OpsError(400,'Unsupported reminder action.');
     }
     if(route==='recovery'){
      const date=clean(input.date),period=clean(input.period),subject=clean(input.subject,100),notes=clean(input.notes,500);
      check(validDate(date)&&period&&subject,'Valid missed class reference required.');
      const existing=get('SELECT * FROM ops_recovery_progress WHERE school=? AND student=? AND date=? AND period=?',a.school,a.id,date,period);
      const completed=input.action==='uncomplete'?null:now();
      if(existing)run('UPDATE ops_recovery_progress SET student_completed=?,notes=?,updated=? WHERE id=?',completed,notes||existing.notes,now(),existing.id);
      else run('INSERT INTO ops_recovery_progress VALUES (?,?,?,?,?,?,?,NULL,?,?)',uuid(),a.school,a.id,date,period,subject,completed,notes,now());
      return {ok:true};
     }
     if(route==='observation'){
      const obs=get('SELECT * FROM ops_student_observations WHERE school=? AND student=? AND id=?',a.school,a.id,clean(input.id));
      check(obs,'Observation unavailable.',404);
      const next=input.action==='dismiss'?'dismissed':'acknowledged';
      run('UPDATE ops_student_observations SET status=?,updated=? WHERE id=?',next,now(),obs.id);
      return {status:next};
     }
     if(route==='question'){
      const pupil=student(a.school,a.id)!;
      if(input.followUp&&input.id){
       const q=get('SELECT * FROM ops_academic_questions WHERE school=? AND student=? AND id=?',a.school,a.id,clean(input.id));
       check(q,'Question unavailable.',404);
       const followUp=clean(input.followUp,1800);check(followUp,'Enter your follow-up question.');
       run("UPDATE ops_academic_questions SET follow_up=?,status='follow-up',answered=NULL WHERE id=?",followUp,q.id);
       const t=teacher(a.school,q.teacher);if(t?.member)notices(a.school,t.member,null,'academic-question',q.id,'A student sent a follow-up question.');
       return {ok:true};
      }
      const text=clean(input.question,1800);check(text,'Enter your academic question.');
      let teacherId=clean(input.teacher),subject=clean(input.subject,100)||null,assignmentId=clean(input.assignment)||null;
      if(assignmentId){
       const x=get("SELECT a.* FROM ops_assignments a JOIN ops_assignment_recipients r ON r.assignment=a.id WHERE a.school=? AND r.student=? AND a.id=? AND a.status='published'",a.school,a.id,assignmentId);
       check(x,'Assignment unavailable.',404);
       teacherId=x.teacher;subject=x.subject;
      }else{
       const slot=slots(a.school,teacherId).find(p=>matchesClass(p,pupil)&&(!subject||p.subject===subject));
       check(slot,'Select one of your subject teachers.',403);
       subject=subject||slot.subject;
      }
      const t=teacher(a.school,teacherId);check(t&&linked(a.school,t),'This teacher is not currently available for questions.');
      const attachment=input.file?.name?sourceFile({...a,id:'student:'+a.id},input.file):null;
      const id=uuid();
      run("INSERT INTO ops_academic_questions(id,school,student,teacher,assignment,subject,question,created,reply,answered,attachment,status) VALUES (?,?,?,?,?,?,?,?,NULL,NULL,?,'open')",id,a.school,a.id,t.identifier,assignmentId,subject,text,now(),attachment);
      notices(a.school,t.member,null,'academic-question',id,'A student asked a question'+(subject?' in '+subject:'')+'.');
      ev(a,'ACADEMIC_QUESTION_SUBMITTED',id,{subject,assignment:assignmentId});
      return {id};
     }
     if(route==='request'){
      if(input.action==='cancel'){
       const r=get('SELECT * FROM ops_student_requests WHERE school=? AND student=? AND id=?',a.school,a.id,clean(input.id));
       check(r&&!r.resolved,'Request cannot be cancelled.',409);
       run("UPDATE ops_student_requests SET status='cancelled',resolved=? WHERE id=?",now(),r.id);
       return {status:'cancelled'};
      }
      const kind=clean(input.kind,50).toLowerCase(),ref=clean(input.reference,150),message=clean(input.message,1800);
      const allowedKinds=['report absence','leave request','correct attendance','query mark','query fee','receipt request','academic support','resource problem','seminar rescheduling'];
      check(allowedKinds.includes(kind)&&ref&&message,'Choose a request type, reference, and explanation.');
      const attachment=input.file?.name?sourceFile({...a,id:'student:'+a.id},input.file):null;
      const durationDays=input.durationDays?Number(input.durationDays):null;
      const endDate=clean(input.endDate,20)||null;
      const subject=clean(input.subject,100)||null;
      const id=uuid();
      run("INSERT INTO ops_student_requests(id,school,student,kind,reference,message,created,attachment,status,subject,duration_days,end_date) VALUES (?,?,?,?,?,?,?,?,'submitted',?,?,?)",id,a.school,a.id,kind,ref,message,now(),attachment,subject,Number.isFinite(durationDays)?durationDays:null,endDate);
      principalNotice(a.school,'student-request',id,'A student submitted a '+kind+' request.');
      ev(a,kind==='report absence'||kind==='leave request'?'STUDENT_ABSENCE_REPORTED':'STUDENT_RECORD_QUERY',id,{kind});
      return {id,status:'submitted'};
     }
     if(route==='upload'){
      check(input.file?.name,'Choose a file to upload.');
      const id=sourceFile({...a,id:'student:'+a.id},input.file);
      ev(a,'STUDENT_DOCUMENT_UPLOADED',id!);
      return {id};
     }
     if(route==='cancel-command'){
      const result=run("UPDATE ops_student_commands SET status='cancelled',finished=? WHERE school=? AND student=? AND id=? AND status='queued'",now(),a.school,a.id,clean(input.id));
      check(result.changes,'Request already closed or unavailable.',409);return {ok:true};
     }
     if(route==='resubmission'){
      const x=studentView(account,today(a.school)).assignments.find(x=>x.id===input.id);
      check(x&&x.score!=null,'Graded assignment unavailable.',404);
      const reason=clean(input.reason,1200);check(reason,'Give a reason.');
      check(!get("SELECT 1 FROM ops_resubmission_reviews WHERE assignment=? AND student=? AND status IN ('requested','approved','submitted')",x.id,a.id),'There is an active request.',409);
      const id=uuid(),stamp=now(),target=get('SELECT t.member FROM ops_assignments x JOIN hub_teachers t ON x.school=t.school AND x.teacher=t.identifier WHERE x.id=? AND t.archived=0',x.id);
      check(target?.member,'Assignment teacher unavailable.');
      run("INSERT INTO ops_resubmission_reviews VALUES (?,?,?,?,'requested',?,?,?,?)",id,x.id,a.id,reason,x.score,x.feedback,stamp,stamp);
      notices(a.school,target.member,null,'resubmission-request',id,'A student requested permission to submit corrected work.');return {id};
     }
     if(route==='extension'){
      const x=studentView(account,today(a.school)).assignments.find(x=>x.id===input.id);
      check(x,'Assignment unavailable.',404);
      const proposed=Date.parse(input.proposed),reason=clean(input.reason,1200);
      check(reason&&Number.isFinite(proposed)&&proposed>Math.max(Date.now(),Date.parse(x.due)),'Choose a later deadline and give a reason.');
      check(!get("SELECT 1 FROM ops_extensions WHERE assignment=? AND student=? AND status='requested'",x.id,a.id),'A request is already awaiting review.',409);
      const id=uuid(),target=get('SELECT t.member FROM ops_assignments x JOIN hub_teachers t ON x.school=t.school AND x.teacher=t.identifier WHERE x.id=? AND t.archived=0',x.id);
      check(target?.member,'Assignment teacher unavailable.');
      run("INSERT INTO ops_extensions VALUES (?,?,?,?,?,'requested',?,NULL)",id,x.id,a.id,new Date(proposed).toISOString(),reason,now());
      notices(a.school,target.member,null,'extension-request',id,'A student requested an assignment extension.');ev(a,'EXTENSION_REQUESTED',id);return {id};
     }
     if(route==='group-task')return groupAction(a,input);
     if(route==='consultation')return consultationAction(a,input);
     if(route==='review-plan')return reviewPlan(a,input);
     let action=route;
     if(route==='command'){
      const match=/^(accept|submit) (?:my |the )?assignment\s+(.+)$/is.exec(clean(input.request,10000));
      if(!match)return studentCommand(a,input);
      action=match[1].toLowerCase()==='submit'?'submit':'accept-assignment';
      const parts=action==='submit'?/^(.+?):\s*(.+)$/s.exec(match[2]):null;
      check(action!=='submit'||parts,'Include your work after the assignment title, separated by a colon.');
      const title=(parts?.[1]??match[2]).trim();
      const matches=studentView(account,today(account.school)).assignments.filter(x=>x.id===title||x.title.toLowerCase()===title.toLowerCase());
      check(matches.length===1,'Specify the title or identifier of one assignment assigned to you.');
      input.id=matches[0].id;
      input.body=parts?.[2];
     }
     if(action==='accept-assignment'){
      const scope=studentView(account,today(account.school));
      const active=scope.assignments.find(item=>item.id===clean(input.id));
      check(active,'Assignment unavailable.',404);
      const receipt=run('INSERT OR IGNORE INTO ops_assignment_receipts VALUES (?,?,?)',active.id,account.student,now());
      if(receipt.changes)ev(a,'ASSIGNMENT_ACCEPTED',active.id,{student:account.student});
      return {ok:true,page:'My Work',message:'Assignment accepted.'};
     }
     if(action==='submit'||action==='draft'){
      const assignment=get("SELECT a.* FROM ops_assignments a JOIN ops_assignment_recipients r ON r.assignment=a.id WHERE a.school=? AND r.student=? AND a.id=? AND a.status='published'",account.school,account.student,clean(input.id));
      const text=clean(input.body,8000), pupil=student(account.school,account.student)!;
      check(assignment&&matchesClass(assignment,pupil)&&(text||input.file?.name),'Assignment or submission unavailable.',403);
      const previous=get('SELECT score FROM ops_submissions WHERE assignment=? AND student=?',assignment.id,account.student);
      const approval=get("SELECT id FROM ops_resubmission_reviews WHERE assignment=? AND student=? AND status='approved' AND prior_score IS ?",assignment.id,a.id,previous?.score??null);
      check(previous?.score==null||approval,'A graded submission requires teacher permission to replace.',409);
      if(action==='draft'){
       check(text&&!input.file,'Drafts contain written work only.');
       run('INSERT OR REPLACE INTO ops_submission_drafts VALUES (?,?,?,?)',assignment.id,a.id,text,now());
       return {ok:true};
      }
      let file=null;
      if(input.file){
       check(input.file.name&&!input.file.staffAttachment,'Choose a local answer file.');
       file=sourceFile({...a,id:'student:'+a.id},input.file);
      }
      if(previous&&!get('SELECT 1 FROM ops_submission_history WHERE assignment=? AND student=?',assignment.id,a.id)){
       run('INSERT INTO ops_submission_history(assignment,student,body,submitted) SELECT assignment,student,body,submitted FROM ops_submissions WHERE assignment=? AND student=?',assignment.id,a.id);
      }
      run('INSERT INTO ops_submission_history(assignment,student,body,file,submitted) VALUES (?,?,?,?,?)',assignment.id,a.id,text,file,now());
      run('DELETE FROM ops_submission_drafts WHERE assignment=? AND student=?',assignment.id,a.id);
      if(approval)run("UPDATE ops_resubmission_reviews SET status='submitted',updated=? WHERE id=?",now(),approval.id);
      run('INSERT INTO ops_submissions(assignment,student,body,submitted) VALUES (?,?,?,?) ON CONFLICT(assignment,student) DO UPDATE SET body=excluded.body,submitted=excluded.submitted',assignment.id,account.student,text,now());
      ev(a,'ASSIGNMENT_SUBMITTED',assignment.id,{student:account.student});return {ok:true,page:'My Work',message:'Your work was submitted.'};
     }
     throw new OpsError(404,'Unknown student operation.');
    }));
   }
   let a=access.identity(req);check(a&&['principal','teacher'].includes(a.role),'Sign in as school staff.',401);
   const route=url.pathname.slice('/staff/api/ops/'.length);
   if(req.method==='GET'){
    if(route==='diagnostics'){
     principal(a);
     const school=a.school;
     return send(200,{
      provider:config.providerStatus?.()??{state:'unconfigured'},
      events:all('SELECT type,COUNT(*) count,MAX(seq) latest FROM ops_events WHERE school=? GROUP BY type',school),
      workflows:all('SELECT id,kind,status,attempts,summary,updated FROM ops_workflow_runs WHERE school=? ORDER BY updated DESC LIMIT 30',school),
      studyRuns:all('SELECT p.id,p.kind,r.status,r.attempts,r.next_at,r.error,r.updated FROM ops_local_study_runs r JOIN ops_student_plans p ON p.id=r.plan WHERE p.school=? ORDER BY r.updated DESC LIMIT 30',school),
      coordinationReviews:get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='coord_local_reviews'")?all('SELECT r.event,r.type,r.status,r.outcome,r.updated,a.status agentStatus,a.model,a.recommendation,a.error,a.attempts FROM coord_local_reviews r LEFT JOIN coord_agent_reviews a ON a.event=r.event WHERE r.school=? ORDER BY r.updated DESC LIMIT 30',school).map(review=>({...review,outcome:json(review.outcome)})):[],
      studentCommands:all('SELECT status,COUNT(*) count FROM ops_student_commands WHERE school=? GROUP BY status',school),
      studentCommandRetries:all("SELECT r.attempts,r.next_at,r.error FROM ops_student_command_retries r JOIN ops_student_commands c ON c.id=r.command WHERE c.school=? AND c.status='queued' ORDER BY r.next_at LIMIT 20",school),
      executions:all('SELECT id,operation,status,created FROM ops_agent_executions WHERE school=? ORDER BY created DESC LIMIT 30',school)
     });
    }
    if(route==='file')return download(res,visibleFile(a,undefined,url.searchParams.get('id')??''),url.searchParams.get('preview')==='1');
    if(route==='workspace'){
     const requested=url.searchParams.get('date');
     return send(200,staffView(a,requested&&validDate(requested)?requested:today(a.school)));
    }
    throw new OpsError(404,'Unknown staff operation.');
   }
   check(req.method==='POST','Method unavailable.',405);
   const input=await body(req);
   a=access.identity(req);check(a,'Staff session ended.',401);
   const actor=a;
   if(route==='teacher-assist')return send(200,await planTeacherRequest(actor,input,req));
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
    if(route==='personal-item')return personalItem(actor,input);
    if(route==='staff-task')return staffTasks(actor,input);
    if(route==='run-workflow')return manualWorkflow(actor,input);
    if(route==='teacher-assist-confirm')return confirmTeacherPlan(actor,input);
    if(route==='teacher-catch-up')return planCatchUp(actor,input);
    if(route==='student-message')return studentMessagePlan(actor,input);
    if(route==='student-support')return supportAction(actor,input);
    if(route==='group-task'){check(actor.role==='teacher','Teacher required.',403);return groupAction(actor,input);}
    if(route==='review-resubmission'){
     const t=self(actor),r=get("SELECT r.*,x.class,x.section,x.subject FROM ops_resubmission_reviews r JOIN ops_assignments x ON x.id=r.assignment WHERE x.school=? AND x.teacher=? AND x.status='published' AND r.id=?",actor.school,t.identifier,clean(input.id));
     check(r&&permitted(actor,t,r)&&matchesClass(r,student(actor.school,r.student)??{}),'Request unavailable.',404);
     check(r.status==='requested'&&['approve','decline'].includes(input.action),'Invalid response or outdated request.',409);
     const status=input.action==='approve'?'approved':'declined';
     run('UPDATE ops_resubmission_reviews SET status=?,updated=? WHERE id=?',status,now(),r.id);
     notices(actor.school,null,r.student,'resubmission-response',r.id,'Your resubmission request was '+status+'.');return {status};
    }
    if(route==='review-extension'){
     const t=self(actor),r=get("SELECT e.*,x.class,x.section,x.subject,x.due FROM ops_extensions e JOIN ops_assignments x ON x.id=e.assignment WHERE x.school=? AND x.teacher=? AND x.status='published' AND e.id=?",actor.school,t.identifier,clean(input.id));
     check(r&&permitted(actor,t,r)&&matchesClass(r,student(actor.school,r.student)??{}),'Request unavailable.',404);
     const approve=input.action==='approve';check(approve||input.action==='decline','Choose approve or decline.');
     check(r.status==='requested'&&(!approve||Date.parse(r.proposed)>Math.max(Date.now(),Date.parse(r.due))),'Request is no longer current.',409);
     const status=approve?'approved':'declined';run('UPDATE ops_extensions SET status=?,resolved=? WHERE id=?',status,now(),r.id);
     notices(actor.school,null,r.student,'extension-response',r.id,'Your deadline extension was '+status+'.');ev(actor,'EXTENSION_'+status.toUpperCase(),r.id);return {status};
    }
    if(route==='publish-resource'){
     const t=self(actor),p=slots(actor.school,t.identifier).find(p=>p.identifier===input.period);
     check(p,'Choose an assigned class.');const title=clean(input.title),description=clean(input.description,3000),kind=clean(input.kind);
     check(title&&['Syllabus','Covered topic','Upcoming topic','Lesson material'].includes(kind),'Choose a resource type and enter a title.');
     const file=sourceFile(actor,input.attachment),id=uuid();
     check(description||file,'Include material or attach a document.');
     run('INSERT INTO ops_learning_resources VALUES (?,?,?,?,?,?,?,?,?,?,?)',id,actor.school,t.identifier,p.class,p.section,p.subject,title,description,kind,file,now());
     for(const student of roster(actor.school,p))notices(actor.school,null,student.identifier,'learning-material',id,title+' is available in My Learning.');
     ev(actor,'LEARNING_MATERIAL_PUBLISHED',id);return {id};
    }
    if(route==='academic-calendar')return calendarAction(actor,input);
    if(route==='consultation')return consultationAction(actor,input);
    if(route==='resolve-student-request'){
     principal(actor);
     const reply=clean(input.reply,1800),r=get('SELECT * FROM ops_student_requests WHERE school=? AND id=?',actor.school,clean(input.id));
     check(r,'Request unavailable.',404);check(reply,'Enter a response.');
     if(r.reply===reply)return {ok:true};
     check(!r.resolved,'Request already resolved.',409);
     const status=clean(input.status,30);
     const nextStatus=['accepted','rejected','completed','requires-clarification'].includes(status)?status:'completed';
     run('UPDATE ops_student_requests SET reply=?,reviewer=?,resolved=?,status=? WHERE id=?',reply,actor.id,now(),nextStatus,r.id);
     notices(actor.school,null,r.student,'student-request-resolved',r.id,'Your '+r.kind+' request has a response.');
     ev(actor,'ACADEMIC_REQUEST_RESOLVED',r.id,{status:nextStatus});return {ok:true,status:nextStatus};
    }
    if(route==='answer-question'){
     const t=self(actor),q=get('SELECT * FROM ops_academic_questions WHERE school=? AND teacher=? AND id=?',actor.school,t.identifier,clean(input.id));
     check(q&&student(actor.school,q.student)&&slots(actor.school,t.identifier).some(slot=>matchesClass(slot,student(actor.school,q.student)!)),'Question unavailable.',404);
     const reply=clean(input.reply,1800);check(reply&&!q.answered,'Enter a response to an open question.');
     run("UPDATE ops_academic_questions SET reply=?,answered=?,status='answered',resolved=? WHERE id=?",reply,now(),now(),q.id);
     notices(actor.school,null,q.student,'academic-answer',q.id,'Your academic question has a reply.');
     ev(actor,'TEACHER_RESPONSE_RECEIVED',q.id,{student:q.student});
     return {ok:true};
    }
    if(route==='verify-recovery'){
     const t=self(actor),rec=get('SELECT * FROM ops_recovery_progress WHERE school=? AND id=?',actor.school,clean(input.id));
     check(rec&&student(actor.school,rec.student)&&slots(actor.school,t.identifier).some(slot=>matchesClass(slot,student(actor.school,rec.student)!)),'Recovery record unavailable.',404);
     run('UPDATE ops_recovery_progress SET teacher_verified=?,updated=? WHERE id=?',now(),now(),rec.id);
     notices(actor.school,null,rec.student,'recovery-verified',rec.id,'Your teacher verified your missed-class recovery for '+rec.subject+'.');
     return {ok:true};
    }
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
 return {handle,tick,stepWorkflows,stepStudyPlans,stepCoverage,stepStudentCommands};
}
