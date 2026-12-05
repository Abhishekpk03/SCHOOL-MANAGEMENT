import {readFileSync} from 'node:fs';
import {createHash,randomBytes,scryptSync,timingSafeEqual} from 'node:crypto';
import type {IncomingMessage,ServerResponse} from 'node:http';
import type {DatabaseSync,SQLInputValue} from 'node:sqlite';
import {DEMO_ACCOUNTS} from './demo-seed.ts';

type Row=Record<string,any>;
const id=()=>crypto.randomUUID();
const stamp=()=>new Date().toISOString();
const secret=()=>randomBytes(32).toString('base64url');
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
const ttl=8*3600000;
const maxFile=8*1024*1024;
const emails=(value:unknown)=>String(value??'').trim().toLowerCase();
const text=(value:unknown,max=140)=>typeof value==='string'?value.trim().slice(0,max):'';
class StaffError extends Error {
 status:number;
 constructor(status:number,message:string){super(message);this.status=status;}
}
function requireThat(condition:unknown,message:string,status=400):asserts condition{
 if(!condition)throw new StaffError(status,message);
}
function passwordHash(password:string,salt=secret()){return salt+':'+scryptSync(password,salt,64).toString('hex');}
function passwordMatches(password:string,stored:string){
 const parts=stored.split(':');
 return timingSafeEqual(Buffer.from(stored),Buffer.from(passwordHash(password,parts[0])));
}
async function json(req:IncomingMessage,max:number){
 const list:Buffer[]=[];let bytes=0;
 for await(const item of req){const chunk=Buffer.from(item);bytes+=chunk.length;requireThat(bytes<=max,'Upload exceeds the size limit.',413);list.push(chunk);}
 try{return JSON.parse(Buffer.concat(list).toString('utf8')||'{}') as Row;}
 catch{throw new StaffError(400,'Invalid request.');}
}
const types:Record<string,string>={
 pdf:'application/pdf',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',xls:'application/vnd.ms-excel',csv:'text/csv',
 docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',doc:'application/msword',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',
 webm:'audio/webm',ogg:'audio/ogg',mp3:'audio/mpeg',m4a:'audio/mp4',wav:'audio/wav'
};
const emojis=['👍','❤️','🎉','👀','✅','🙏'];
export function createStaffPlatform(db:DatabaseSync,options:{setupKey?:string;publicOrigin?:string;allowLoopbackAliases?:boolean;lanOrigins?:string[];demo?:boolean}={}){
 db.exec(readFileSync(new URL('./staff-schema.sql',import.meta.url),'utf8'));
 const streams=new Map<string,{member:Row;res:ServerResponse;token:string}>();
 const typing=new Map<string,{conversation:string;member:string;until:number}>();
 const rates=new Map<string,{count:number;until:number}>();
 const get=(sql:string,...args:SQLInputValue[])=>db.prepare(sql).get(...args) as Row|undefined;
 const all=(sql:string,...args:SQLInputValue[])=>db.prepare(sql).all(...args) as Row[];
 const run=(sql:string,...args:SQLInputValue[])=>db.prepare(sql).run(...args);
 const principal=(actor:Row)=>requireThat(actor.role==='principal','Principal permission required.',403);
 const auth=(token:string)=>get(`SELECT m.*,u.email,s.name school_name FROM staff_sessions x JOIN staff_members m ON m.id=x.member JOIN staff_users u ON u.id=m.user JOIN staff_schools s ON s.id=m.school WHERE x.token=? AND x.expires>? AND m.status='active'`,token,Date.now());
 const visible=(actor:Row,conversation:string)=>get(`SELECT c.*,cm.admin,cm.muted FROM staff_conversations c JOIN staff_conversation_members cm ON c.id=cm.conversation WHERE c.id=? AND cm.member=? AND c.school=?`,conversation,actor.id,actor.school);
 const event=(actor:Row,kind:string,entity:string,conversation:string|null=null,payload:Row={})=>{
  run('INSERT INTO staff_events(id,school,conversation,actor,kind,entity,at,payload) VALUES (?,?,?,?,?,?,?,?)',id(),actor.school,conversation,actor.id,kind,entity,stamp(),JSON.stringify(payload));
  run('INSERT INTO staff_audit VALUES (?,?,?,?,?,?)',id(),actor.school,actor.id,kind,entity,stamp());
 };
 function notify(school:string,conversation?:string,message?:string){
  for(const [connection,stream] of streams){
   if(stream.member.school!==school)continue;
   if(!auth(stream.token)){stream.res.end();streams.delete(connection);continue;}
   if(conversation&&!visible(stream.member,conversation))continue;
   // Revocation must invalidate the whole cached conversation list, including a removed member.
   stream.res.write('event: sync\ndata: '+JSON.stringify(message ? {conversation,message} : {})+'\n\n');
  }
 }
 function transact<T>(fn:()=>T):T{
  db.exec('BEGIN IMMEDIATE');
  try{const result=fn();db.exec('COMMIT');return result;}catch(error){db.exec('ROLLBACK');throw error;}
 }
 function limit(key:string,max:number){
  const now=Date.now(), item=rates.get(key);
  if(!item||item.until<now)rates.set(key,{count:1,until:now+60000});
  else{item.count++;requireThat(item.count<=max,'Too many requests. Try again shortly.',429);}
 }
 function credentials(input:Row){
  const email=emails(input.email), name=text(input.name,80), password=String(input.password??'');
  requireThat(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)&&email.length<=160&&name.length>=2&&password.length>=12&&password.length<=128,'Enter a name, valid email and password with 12–128 characters.');
  return {email,name,password};
 }
 function addMember(school:string,input:ReturnType<typeof credentials>,role:'teacher'|'principal',department:string|null,status:string){
  let account=get('SELECT * FROM staff_users WHERE email=?',input.email);
  if(account)requireThat(passwordMatches(input.password,account.password),'Use the existing account password or another email.',409);
  else{
   account={id:id()};run('INSERT INTO staff_users VALUES (?,?,?,?)',account.id,input.email,passwordHash(input.password),stamp());
  }
  requireThat(!get('SELECT 1 FROM staff_members WHERE school=? AND user=?',school,account.id),'This account already belongs to the school.',409);
  const member=id();
  run('INSERT INTO staff_members VALUES (?,?,?,?,?,?,?,?)',member,school,account.id,input.name,role,department,status,role==='principal'?1:0);
  return {id:member,school,role,department};
 }
 function room(actor:Row,name:string,type:string,description='',auto:string|null=null,department:string|null=null,directKey:string|null=null){
  const convo=id();
  run('INSERT INTO staff_conversations(id,school,type,name,description,owner,auto,department,direct_key,created) VALUES (?,?,?,?,?,?,?,?,?,?)',convo,actor.school,type,name,description,actor.id,auto,department,directKey,stamp());
  run('INSERT INTO staff_conversation_members(conversation,member,admin) VALUES (?,?,1)',convo,actor.id);
  return convo;
 }
 function enroll(actor:Row){
  run(`INSERT OR IGNORE INTO staff_conversation_members(conversation,member) SELECT id,? FROM staff_conversations WHERE school=? AND (auto='all' OR (auto='department' AND department=?))`,actor.id,actor.school,actor.department??null);
 }
 function starter(actor:Row,depts:string[]){
  room(actor,'Official announcements','announcement','School-wide circulars and urgent updates.','all');
  room(actor,'All Teaching Staff','group','Staff-wide discussion.','all');
  for(const name of ['Examination Committee','Academic Planning Committee','School Event Committee','Staff Coordination'])room(actor,name,'group');
  for(const name of depts){
   const department=id();run('INSERT INTO staff_departments VALUES (?,?,?)',department,actor.school,name);
   room(actor,name+' Department','group',name+' teaching team.','department',department);
   room(actor,name+' announcements','announcement','Official updates for '+name+'.','department',department);
  }
 }
 function message(convo:string,messageId:string){
  const row=get('SELECT * FROM staff_messages WHERE id=? AND conversation=?',messageId,convo);
  requireThat(row,'Message unavailable.',404);return row;
 }
 function files(msg:string){
  return all('SELECT id,name,mime,size FROM staff_attachments WHERE message=? ORDER BY created,id',msg);
 }
 function hydrate(row:Row,actor:Row){
  const label=get('SELECT name FROM staff_members WHERE id=?',row.sender)?.name;
  return {id:row.id,seq:row.seq,sender:row.sender,senderName:label,content:row.deleted?'':row.content,kind:row.kind,reply:row.reply,forwarded:row.forwarded,created:row.created,edited:row.edited,deleted:row.deleted,pinned:row.deleted?0:row.pinned,attachments:row.deleted?[]:files(row.id),
   reactions:row.deleted?[]:all('SELECT emoji,COUNT(*) count,MAX(member=?) mine FROM staff_reactions WHERE message=? GROUP BY emoji',actor.id,row.id),
   bookmarked:Boolean(get('SELECT 1 FROM staff_bookmarks WHERE message=? AND member=?',row.id,actor.id)),
   receipts:row.sender===actor.id?get('SELECT COUNT(*) delivered,COUNT(read_at) read FROM staff_receipts WHERE message=? AND member<>?',row.id,actor.id):undefined};
 }
 function workspace(actor:Row){
  const directory=all(`SELECT m.id,m.name,m.role,m.department,d.name department_name,m.status,m.group_permission FROM staff_members m LEFT JOIN staff_departments d ON d.id=m.department WHERE m.school=? AND (m.status='active' OR ?='principal') ORDER BY m.name`,actor.school,actor.role).map(row=>({...row,online:[...streams.values()].some(stream=>stream.member.id===row.id)}));
  const conversations=all(`SELECT c.id,c.type,c.name,c.description,c.archived,c.ai_enabled,c.image,c.auto,c.owner,m.admin,m.muted,
   (SELECT COUNT(*) FROM staff_messages x WHERE x.conversation=c.id AND x.sender<>? AND x.deleted IS NULL AND NOT EXISTS(SELECT 1 FROM staff_receipts r WHERE r.message=x.id AND r.member=? AND r.read_at IS NOT NULL)) unread,
   (SELECT MAX(seq) FROM staff_messages WHERE conversation=c.id) last
   FROM staff_conversations c JOIN staff_conversation_members m ON m.conversation=c.id WHERE m.member=? AND c.school=? ORDER BY last DESC,c.name`,actor.id,actor.id,actor.id,actor.school)
   .map(c=>({...c,name:c.type==='direct'?(get('SELECT m.name FROM staff_members m JOIN staff_conversation_members cm ON cm.member=m.id WHERE cm.conversation=? AND m.id<>?',c.id,actor.id)?.name??'Direct message'):c.name}));
  const departments=all('SELECT id,name FROM staff_departments WHERE school=? ORDER BY name',actor.school);
  return {actor:{id:actor.id,name:actor.name,role:actor.role,email:actor.email,schoolName:actor.school_name,groupPermission:actor.group_permission},directory,conversations,departments};
 }
 function loadConversation(actor:Row,convo:Row,params:URLSearchParams){
  const q=text(params.get('q'),120), before=Number(params.get('before'))||Number.MAX_SAFE_INTEGER, bookmarked=params.get('bookmarks')==='1';
  const filter=q?' AND m.deleted IS NULL AND instr(lower(m.content),lower(?))>0':'';
  const bookmark=bookmarked?' AND EXISTS(SELECT 1 FROM staff_bookmarks b WHERE b.message=m.id AND b.member=?)':'';
  const paramsSql:SQLInputValue[]=[convo.id,before];if(q)paramsSql.push(q);if(bookmarked)paramsSql.push(actor.id);
  const rows=all('SELECT m.* FROM staff_messages m WHERE m.conversation=? AND m.seq<?'+filter+bookmark+' ORDER BY m.seq DESC LIMIT 51',...paramsSql);
  const shown=rows.slice(0,50);
  let changed=false;
  if(!q&&!bookmarked&&shown.length)transact(()=>{
   for(const row of shown)if(row.sender!==actor.id&&!row.deleted){
    const inserted=run('INSERT OR IGNORE INTO staff_receipts(message,member,delivered) VALUES (?,?,?)',row.id,actor.id,stamp());
    if(inserted.changes)changed=true;
   }
  });
  if(changed)notify(actor.school,convo.id);
  const members=all('SELECT m.id,m.name,m.role,m.status,cm.admin FROM staff_conversation_members cm JOIN staff_members m ON m.id=cm.member WHERE cm.conversation=? ORDER BY m.name',convo.id);
  const attachments=all(`SELECT a.id,a.name,a.mime,a.size FROM staff_attachments a JOIN staff_messages m ON m.id=a.message WHERE m.deleted IS NULL AND a.conversation=? ORDER BY a.created DESC LIMIT 60`,convo.id);
  const pins=all('SELECT id,content,created FROM staff_messages WHERE conversation=? AND pinned=1 AND deleted IS NULL ORDER BY seq DESC LIMIT 30',convo.id);
  const history=convo.type==='direct'?[]:all('SELECT kind,at FROM staff_events WHERE conversation=? AND kind IN (\'GROUP_CREATED\',\'GROUP_MEMBERSHIP_CHANGED\',\'GROUP_SETTINGS_CHANGED\',\'ANNOUNCEMENT_PUBLISHED\') ORDER BY seq DESC LIMIT 20',convo.id);
  return {messages:shown.reverse().map(row=>hydrate(row,actor)),hasMore:rows.length>50,members,attachments,pins,history,typing:[...typing.values()].filter(t=>t.conversation===convo.id&&t.member!==actor.id&&t.until>Date.now()).map(t=>members.find(m=>m.id===t.member)?.name).filter(Boolean)};
 }
 function upload(actor:Row,convo:Row,input:Row){
  const filename=text(input.name,160).replace(/[\x00-\x1f/\\]/g,'_');
  const ext=filename.split('.').at(-1)?.toLowerCase()??'', mime=types[ext];
  const data=typeof input.data==='string'?input.data:'';
  requireThat(mime&&data.length&&data.length<=Math.ceil(maxFile/3)*4&&/^[A-Za-z0-9+/]*={0,2}$/.test(data),'Choose a supported document, image or audio file up to 8 MB.',415);
  const buffer=Buffer.from(data,'base64');
  requireThat(buffer.length>0&&buffer.length<=maxFile,'Attachment size is invalid.');
  if(['doc','xls'].includes(ext))requireThat(buffer.subarray(0,8).equals(Buffer.from([208,207,17,224,161,177,26,225])),'Invalid legacy Office document.',415);
  if(ext==='pdf')requireThat(buffer.subarray(0,5).toString()==='%PDF-','Invalid PDF file.',415);
  if(['docx','xlsx'].includes(ext))requireThat(buffer.subarray(0,2).toString()==='PK','Invalid Office document.',415);
  if(ext==='png')requireThat(buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),'Invalid PNG image.',415);
  if(['jpeg','jpg'].includes(ext))requireThat(buffer[0]===255&&buffer[1]===216,'Invalid JPEG image.',415);
  if(ext==='gif')requireThat(/^GIF8[79]a/.test(buffer.subarray(0,6).toString()),'Invalid GIF image.',415);
  if(ext==='webp')requireThat(buffer.subarray(0,4).toString()==='RIFF'&&buffer.subarray(8,12).toString()==='WEBP','Invalid WebP image.',415);
  const attachment=id();
  run('INSERT INTO staff_attachments VALUES (?,?,NULL,?,?,?,?,?,?)',attachment,convo.id,actor.id,filename,mime,buffer.length,buffer,stamp());
  event(actor,'ATTACHMENT_UPLOADED',attachment,convo.id,{mime,bytes:buffer.length});
  return {id:attachment,name:filename,mime};
 }
 function post(actor:Row,convo:Row,input:Row){
  requireThat(!convo.archived,'This conversation is archived.',409);
  if(convo.type==='announcement')principal(actor);
  const nonce=text(input.nonce,100), duplicate=nonce&&get('SELECT id,conversation FROM staff_messages WHERE sender=? AND nonce=?',actor.id,nonce);
  requireThat(nonce.length>=10,'Missing message request ID.');
  if(duplicate){requireThat(duplicate.conversation===convo.id,'Message request ID is already in use.',409);return {id:duplicate.id};}
  let body=text(input.content,8000);
  const requested=Array.isArray(input.attachments)?[...new Set(input.attachments.map(String))]:[];
  requireThat(requested.length<=6,'Attach up to six files per message.');
  const reply=input.reply?message(convo.id,String(input.reply)).id:null;
  const source=input.forward?get('SELECT * FROM staff_messages WHERE id=? AND deleted IS NULL',String(input.forward)):undefined;
  if(input.forward){
   requireThat(!requested.length,'Send forwarded and newly attached files separately.');
   requireThat(source&&visible(actor,source.conversation),'Forward source unavailable.',404);
   // A forwarded message is a deliberate re-share by an authorized participant. Principal-only publications keep their original audience.
   const original=visible(actor,source.conversation)!;
   requireThat(original.type!=='announcement'||actor.role==='principal','Only the principal can forward an official announcement.',403);
   body=source.content;
  }
  requireThat(body||requested.length||source&&files(source.id).length,'Write a message or attach a file.');
  const kind=convo.type==='announcement'?'announcement':requested.length===1?(get('SELECT mime FROM staff_attachments WHERE id=? AND uploader=? AND conversation=?',requested[0],actor.id,convo.id)?.mime.startsWith('audio/')?'voice':'attachment'):requested.length?'attachment':source?'forwarded':'text';
  const msg=id();
  run('INSERT INTO staff_messages(id,school,conversation,sender,content,kind,reply,forwarded,created,nonce) VALUES (?,?,?,?,?,?,?,?,?,?)',msg,actor.school,convo.id,actor.id,body,kind,reply,source?1:0,stamp(),nonce);
  for(const attachment of requested){
   const linked=run('UPDATE staff_attachments SET message=? WHERE id=? AND conversation=? AND uploader=? AND message IS NULL',msg,attachment,convo.id,actor.id);
   requireThat(linked.changes===1,'One attachment is unavailable.',404);
  }
  if(source)for(const a of all('SELECT * FROM staff_attachments WHERE message=?',source.id)){
   run('INSERT INTO staff_attachments VALUES (?,?,?,?,?,?,?,?,?)',id(),convo.id,msg,actor.id,a.name,a.mime,a.size,a.body,stamp());
  }
  run(`INSERT INTO staff_notifications SELECT lower(hex(randomblob(16))),cm.member,?,?,?, ?,NULL FROM staff_conversation_members cm JOIN staff_members m ON m.id=cm.member WHERE cm.conversation=? AND cm.member<>? AND cm.muted=0 AND m.status='active'`,convo.id,msg,convo.type==='announcement'?'announcement':'message',stamp(),convo.id,actor.id);
  const mentions=body.match(/@\{[a-zA-Z0-9-]+\}/g)??[];
  for(const mention of new Set(mentions)){
   const member=mention.slice(2,-1);
   if(member!==actor.id&&get('SELECT 1 FROM staff_conversation_members WHERE conversation=? AND member=?',convo.id,member))run('INSERT OR IGNORE INTO staff_notifications VALUES (?,?,?,?,?,?,NULL)',id(),member,convo.id,msg,'mention',stamp());
  }
  event(actor,convo.type==='announcement'?'ANNOUNCEMENT_PUBLISHED':'MESSAGE_CREATED',msg,convo.id,{reply,forwarded:Boolean(source),visibility:'conversation_members'});
  return {id:msg};
 }
 function setMember(actor:Row,convo:Row,input:Row){
  requireThat(convo.type==='group'&&!convo.auto&&(convo.admin||actor.role==='principal'),'Group administrator permission required.',403);
  const target=get("SELECT * FROM staff_members WHERE id=? AND school=? AND status='active'",String(input.member),actor.school);
  requireThat(target,'Staff member unavailable.',404);
  if(input.operation==='remove'){
   requireThat(target.id!==convo.owner,'The group owner cannot be removed.');
   run('DELETE FROM staff_conversation_members WHERE conversation=? AND member=?',convo.id,target.id);
   run('DELETE FROM staff_notifications WHERE conversation=? AND member=?',convo.id,target.id);
  }else{
   requireThat(input.operation==='add'||input.operation==='admin'||input.operation==='member','Choose a valid membership action.');
   if(input.operation==='add')run('INSERT OR IGNORE INTO staff_conversation_members(conversation,member) VALUES (?,?)',convo.id,target.id);
   else run('UPDATE staff_conversation_members SET admin=? WHERE conversation=? AND member=? AND member<>?',input.operation==='admin'?1:0,convo.id,target.id,convo.owner);
  }
  event(actor,'GROUP_MEMBERSHIP_CHANGED',target.id,convo.id,{operation:input.operation});
 }

 function cookie(req:IncomingMessage){const raw=req.headers.cookie?.match(/(?:^|; )staff_session=([A-Za-z0-9_-]{43})(?:;|$)/)?.[1];return raw?digest(raw):'';}
 function session(res:ServerResponse,member:string){
  const token=secret();
  run('DELETE FROM staff_sessions WHERE expires<=?',Date.now());
  run('INSERT INTO staff_sessions VALUES (?,?,?,?)',digest(token),member,Date.now()+ttl,Date.now());
  res.setHeader('Set-Cookie','staff_session='+token+'; Path=/staff; HttpOnly; SameSite=Strict; Max-Age=28800'+(options.publicOrigin?.startsWith('https:')?'; Secure':''));
 }
 function originFor(req:IncomingMessage){
  if(options.publicOrigin)return options.publicOrigin;
  const host=String(req.headers.host??'');
  if(options.lanOrigins?.includes('http://'+host))return 'http://'+host;
  const allowed=options.allowLoopbackAliases?/^(?:127\.0\.0\.[1-3]|localhost)(?::\d+)?$/:/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/;
  requireThat(allowed.test(host),'This hostname is not configured for Staff Communication.',403);
  return 'http://'+host;
 }
 const timer=setInterval(()=>{
  for(const [connection,stream] of streams){
   if(!auth(stream.token)){stream.res.end();streams.delete(connection);}
   else stream.res.write(': heartbeat\n\n');
  }
  for(const [key,item] of typing)if(item.until<Date.now())typing.delete(key);
  for(const [key,item] of rates)if(item.until<Date.now())rates.delete(key);
 },12000);timer.unref();
 function close(){clearInterval(timer);for(const stream of streams.values())stream.res.end();streams.clear();}
 async function handle(req:IncomingMessage,res:ServerResponse,url:URL):Promise<boolean>{
  const path=url.pathname;
  if(!path.startsWith('/staff/api/'))return false;
  const send=(status:number,body:unknown)=>{
   res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(body));return true;
  };
  try{
   const origin=originFor(req), method=req.method;
   if(method==='POST'){
    requireThat(!req.headers.origin||req.headers.origin===origin,'This request must originate from the staff workspace.',403);
    requireThat(String(req.headers['content-type']??'').startsWith('application/json'),'Send a JSON request.',415);
   }
   const hasHodTable=Boolean(get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='inst_department_heads'"));
   const isMemberHod=(schoolId:string,memberId:string)=>hasHodTable&&Boolean(get('SELECT 1 FROM inst_department_heads WHERE school=? AND member_id=? AND active=1',schoolId,memberId));
   const token=cookie(req), actor=auth(token);
   if(method==='GET'&&path.endsWith('/status')){
    const isHod=actor?isMemberHod(String(actor.school),String(actor.id)):false;
    const effectiveRole=actor?(actor.role==='principal'?'principal':isHod?'hod':'teacher'):null;
    return send(200,{
     authenticated:Boolean(actor),
     setupAvailable:Boolean(options.setupKey&&!get('SELECT 1 FROM staff_schools LIMIT 1')),
     demoMode:Boolean(options.demo),
     actor:actor?{id:actor.id,name:actor.name,role:actor.role,effectiveRole,email:actor.email,isHod}:null,
     ...(options.demo?{demoAccounts:DEMO_ACCOUNTS.filter(a=>a.role==='principal'||a.role==='hod'||a.role==='teacher')}:{})
    });
   }
   if(method==='POST'&&path==='/staff/api/recover'){
    limit(String(req.socket.remoteAddress)+':staff-recover',8);
    const input=await json(req,16000), email=emails(input.email);
    const code=text(input.code,65), password=typeof input.password==='string'?input.password:'';
    const local=!options.publicOrigin&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress??'');
    requireThat((local?/^[a-fA-F0-9]{12,64}$/:/^[a-fA-F0-9]{64}$/).test(code)&&password.length>=(local?1:12)&&password.length<=128,local?'Enter the issued recovery code and a new password.':'Enter the issued recovery code and a password with 12–128 characters.');
    const school=transact(()=>{
     const account=get("SELECT u.id,m.school,m.id member FROM staff_recovery r JOIN staff_users u ON u.id=r.user JOIN staff_members m ON m.user=u.id WHERE r.token=? AND r.expires>? AND u.email=? AND m.role='principal' AND m.status='active'",digest(code.toLowerCase()),Date.now(),email);
     requireThat(account,'Recovery code is invalid, expired, or already used.',403);
     run('UPDATE staff_users SET password=? WHERE id=?',passwordHash(password),account.id);
     run('DELETE FROM staff_recovery WHERE user=?',account.id);
     run('DELETE FROM staff_sessions WHERE member IN (SELECT id FROM staff_members WHERE user=?)',account.id);
     event({id:account.member,school:account.school},'PASSWORD_RESET',account.id);
     return account.school;
    });
    notify(school);
    return send(200,{ok:true});
   }
   if(method==='POST'&&['/staff/api/login','/staff/api/setup','/staff/api/join'].includes(path)){
    limit(String(req.socket.remoteAddress)+':'+path,24);
    const input=await json(req,16000);
    if(path.endsWith('/login')){
     const account=get('SELECT * FROM staff_users WHERE email=?',emails(input.email)), password=String(input.password??'');
     requireThat(password.length<=128&&account&&passwordMatches(password,account.password),'Email or password is incorrect.',401);
     const memberships=all("SELECT m.id,m.school,m.role,s.name FROM staff_members m JOIN staff_schools s ON s.id=m.school WHERE m.user=? AND m.status='active' ORDER BY s.name",account.id);
     if(memberships.length>1&&!input.school)return send(200,{schools:memberships});
     const membership=input.school?memberships.find(m=>m.id===input.school):memberships[0];
     requireThat(membership,'No active school membership. Ask your principal to approve or reactivate access.',403);
     const intended=typeof input.intendedRole==='string'?input.intendedRole:'';
     if(intended){
      const hod=isMemberHod(String(membership.school),String(membership.id));
      if(intended==='principal')requireThat(membership.role==='principal','This account does not have Principal access. Sign in from the matching workspace.',403);
      else if(intended==='hod')requireThat(hod||membership.role==='principal','This account is not assigned as a Head of Department (HOD).',403);
      else if(intended==='teacher')requireThat(membership.role==='teacher','This is a Principal account. Open the Principal workspace to sign in.',403);
     }
     if(token)run('DELETE FROM staff_sessions WHERE token=?',token);
     session(res,membership.id);return send(200,{ok:true,role:membership.role,isHod:isMemberHod(String(membership.school),String(membership.id))});
    }
    const register=credentials(input);
    if(path.endsWith('/setup')){
     const key=String(input.key??''), name=text(input.school,120);
     requireThat(options.setupKey&&key.length<=300&&timingSafeEqual(Buffer.from(digest(key)),Buffer.from(digest(options.setupKey))),'Invalid setup key.',403);
     requireThat(name.length>=2,'Enter the school name.');
     const departments=[...new Set(String(input.departments??'').split(',').map(v=>text(v,50)).filter(Boolean))].slice(0,25);
     const created=transact(()=>{
      requireThat(!get('SELECT 1 FROM staff_schools LIMIT 1'),'Initial setup has already been completed.',409);
      const school=id();run('INSERT INTO staff_schools(id,name,created) VALUES (?,?,?)',school,name,stamp());
      const contact=addMember(school,register,'principal',null,'active');starter(contact,departments);event(contact,'SCHOOL_CREATED',school);return contact;
     });
     session(res,created.id);return send(201,{ok:true});
    }
    const invitation=text(input.invitation,140), code=text(input.code,140);
    requireThat(invitation||code,'Enter an invitation token or joining code.');
    const joined=transact(()=>{
     const invite=invitation?get('SELECT * FROM staff_invites WHERE token=? AND used IS NULL AND expires>?',digest(invitation),Date.now()):null;
     if(invitation)requireThat(invite&&invite.email===register.email,'Invitation is invalid, expired, or belongs to a different email.',403);
     const school=invite?.school??get('SELECT id FROM staff_schools WHERE join_hash=?',digest(code))?.id;
     requireThat(school,'Joining code is invalid.',403);
     const member=addMember(school,register,'teacher',invite?.department??null,invite?'active':'pending');
     if(invite){run('UPDATE staff_invites SET used=? WHERE token=?',member.id,invite.token);enroll(member);}
     event(member,invite?'INVITATION_ACCEPTED':'MEMBERSHIP_REQUESTED',member.id);return {member,active:Boolean(invite)};
    });
    if(joined.active)session(res,joined.member.id);
    notify(joined.member.school);return send(201,{active:joined.active});
   }
   requireThat(actor,'Sign in with an active staff account.',401);
   if(method==='GET'&&path.endsWith('/workspace'))return send(200,workspace(actor));
   if(method==='GET'&&path.endsWith('/notifications')){
    return send(200,{inbox:all('SELECT n.id,n.kind,n.conversation,n.message,n.created,n.seen FROM staff_notifications n JOIN staff_conversation_members m ON m.conversation=n.conversation AND m.member=n.member WHERE n.member=? ORDER BY n.created DESC LIMIT 60',actor.id)});
   }
   if(method==='GET'&&path.endsWith('/stream')){
    requireThat([...streams.values()].filter(item=>item.member.id===actor.id).length<10,'Too many open staff streams.',429);
    res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache, no-transform','Connection':'keep-alive','X-Accel-Buffering':'no'});
    res.flushHeaders();
    const connection=id();streams.set(connection,{member:actor,res,token});
    res.write('retry: 1200\nevent: sync\ndata: {}\n\n');notify(actor.school);
    res.on('close',()=>{streams.delete(connection);notify(actor.school);});return true;
   }
   const convoID=url.searchParams.get('conversation')??''; let convo=convoID?visible(actor,convoID):null;
   if(convoID)requireThat(convo,'Conversation unavailable.',404);
   if(method==='GET'&&path.endsWith('/conversation')){
    requireThat(convo,'Choose a conversation.');return send(200,loadConversation(actor,convo,url.searchParams));
   }
   if(method==='GET'&&path.endsWith('/file')){
    const file=get('SELECT a.*,m.deleted FROM staff_attachments a LEFT JOIN staff_messages m ON m.id=a.message WHERE a.id=?',url.searchParams.get('id')??'');
    const access=file&&visible(actor,file.conversation);
    requireThat(file&&access&&!file.deleted&&(file.message||file.id===access.image||file.uploader===actor.id),'Attachment unavailable.',404);
    const inline=/^(image\/|audio\/|application\/pdf$|text\/csv$)/.test(file.mime)&&url.searchParams.get('preview')==='1';
    const disposition=(inline?'inline':'attachment')+"; filename*=UTF-8''"+encodeURIComponent(file.name).replace(/'/g,'%27');
    res.writeHead(200,{'Content-Type':inline?file.mime:'application/octet-stream','Content-Length':file.size,'Content-Disposition':disposition,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"});
    res.end(file.body);return true;
   }
   requireThat(method==='POST','Endpoint unavailable.',404);
   limit(actor.id+':'+(path.endsWith('/upload')?'upload':'action'),path.endsWith('/upload')?15:150);
   const input=await json(req,path.endsWith('/upload')?Math.ceil(maxFile/3)*4+16000:35000);
   if(path.endsWith('/logout')){
    run('DELETE FROM staff_sessions WHERE token=?',token);
    res.setHeader('Set-Cookie','staff_session=; Path=/staff; HttpOnly; SameSite=Strict; Max-Age=0');notify(actor.school);return send(200,{ok:true});
   }
   if(path.endsWith('/typing')){
    requireThat(convo&&!convo.archived,'Conversation unavailable.',404);
    const key=convo.id+':'+actor.id, previous=typing.get(key);
    typing.set(key,{conversation:convo.id,member:actor.id,until:Date.now()+4000});
    if(!previous||previous.until-Date.now()<2200)notify(actor.school,convo.id);
    return send(200,{ok:true});
   }


   requireThat(auth(token),'Sign in with an active staff account.',401);
   if(convoID){convo=visible(actor,convoID);requireThat(convo,'Conversation unavailable.',404);}
   const result=transact(()=>{
    if(path.endsWith('/profile')){
     const name=text(input.name,80);requireThat(name.length>=2,'Enter your display name.');
     run('UPDATE staff_members SET name=? WHERE id=?',name,actor.id);event(actor,'PROFILE_UPDATED',actor.id);return {ok:true};
    }
    if(path.endsWith('/invite')){
     principal(actor);
     const email=emails(input.email), department=input.department?String(input.department):null;
     requireThat(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)&&email.length<=160,'Enter a valid email.');
     if(department)requireThat(get('SELECT 1 FROM staff_departments WHERE id=? AND school=?',department,actor.school),'Department unavailable.');
     const raw=secret();
     run('INSERT INTO staff_invites VALUES (?,?,?,?,?,?,NULL)',digest(raw),actor.school,email,department,actor.id,Date.now()+48*3600000);
     event(actor,'INVITATION_CREATED',digest(raw));return {link:origin+'/staff/#invite='+encodeURIComponent(raw),expiresHours:48};
    }
    if(path.endsWith('/join-code')){
     principal(actor);
     const code=randomBytes(12).toString('base64url');
     run('UPDATE staff_schools SET join_hash=? WHERE id=?',digest(code),actor.school);
     event(actor,'JOIN_CODE_ROTATED',actor.school);return {code};
    }
    if(path==='/staff/api/member'){
     principal(actor);
     const member=get("SELECT * FROM staff_members WHERE id=? AND school=? AND role='teacher'",String(input.member),actor.school);
     requireThat(member,'Teacher unavailable.',404);
     if(input.status!==undefined){
      requireThat(['active','inactive'].includes(input.status),'Invalid member status.');
      run('UPDATE staff_members SET status=? WHERE id=?',input.status,member.id);
      if(input.status==='active')enroll(member);
      else run('DELETE FROM staff_sessions WHERE member=?',member.id);
     }
     if(input.groupPermission!==undefined)run('UPDATE staff_members SET group_permission=? WHERE id=?',input.groupPermission===true?1:0,member.id);
     if(input.department!==undefined){
      const dep=input.department?String(input.department):null;
      if(dep)requireThat(get('SELECT 1 FROM staff_departments WHERE id=? AND school=?',dep,actor.school),'Department unavailable.');
      run("DELETE FROM staff_conversation_members WHERE member=? AND conversation IN (SELECT id FROM staff_conversations WHERE school=? AND auto='department')",member.id,actor.school);
      run('UPDATE staff_members SET department=? WHERE id=?',dep,member.id);
      const updated=get('SELECT * FROM staff_members WHERE id=?',member.id)!;if(updated.status==='active')enroll(updated);
     }
     event(actor,'STAFF_MEMBERSHIP_CHANGED',member.id);return {ok:true};
    }
    if(path.endsWith('/direct')){
     const peer=get("SELECT id FROM staff_members WHERE id=? AND school=? AND status='active' AND id<>?",String(input.member),actor.school,actor.id);
     requireThat(peer,'Staff member unavailable.',404);
     const key=[actor.id,peer.id].sort().join(':');
     const original=get('SELECT id FROM staff_conversations WHERE direct_key=?',key);
     if(original)return {id:original.id};
     const direct=room(actor,'Direct message','direct','',null,null,key);
     run('INSERT INTO staff_conversation_members(conversation,member) VALUES (?,?)',direct,peer.id);
     event(actor,'CONVERSATION_CREATED',direct,direct);return {id:direct};
    }
    if(path==='/staff/api/group'){
     requireThat(actor.role==='principal'||actor.group_permission,'Group creation is restricted to permitted staff.',403);
     const name=text(input.name,80);requireThat(name.length>=2,'Enter a group name.');
     const group=room(actor,name,'group',text(input.description,500));
     event(actor,'GROUP_CREATED',group,group);
     for(const member of (Array.isArray(input.members)?[...new Set(input.members.map(String))]:[]).slice(0,80)){
      if(member!==actor.id)setMember(actor,visible(actor,group)!,{member,operation:'add'});
     }
     return {id:group};
    }
    requireThat(convo,'Conversation unavailable.',404);
    if(path.endsWith('/upload')){requireThat(!convo.archived,'This conversation is archived.',409);if(convo.type==='announcement')principal(actor);return upload(actor,convo,input);}
    if(path.endsWith('/message'))return post(actor,convo,input);
    if(path.endsWith('/group-member')){setMember(actor,convo,input);return {ok:true};}
    if(path.endsWith('/settings')){
     if(input.muted!==undefined)run('UPDATE staff_conversation_members SET muted=? WHERE conversation=? AND member=?',input.muted===true?1:0,convo.id,actor.id);
     if(['archived','aiEnabled','name','description','image'].some(key=>input[key]!==undefined)){
      requireThat(convo.type!=='direct'&&(convo.admin||actor.role==='principal'),'Group administrator permission required.',403);
      const name=input.name!==undefined?text(input.name,80):convo.name;
      requireThat(name.length>=2,'Enter a group name.');
      const image=input.image===undefined?convo.image:input.image||null;
      if(image)requireThat(get("SELECT 1 FROM staff_attachments WHERE id=? AND conversation=? AND uploader=? AND mime LIKE 'image/%'",image,convo.id,actor.id)||image===convo.image,'Choose an uploaded group image.');
      run('UPDATE staff_conversations SET name=?,description=?,archived=?,ai_enabled=?,image=? WHERE id=?',name,input.description!==undefined?text(input.description,500):convo.description,input.archived!==undefined?Number(Boolean(input.archived)):convo.archived,input.aiEnabled!==undefined?Number(Boolean(input.aiEnabled)):convo.ai_enabled,image,convo.id);
      event(actor,'GROUP_SETTINGS_CHANGED',convo.id,convo.id);
     }
     return {ok:true};
    }
    if(path.endsWith('/read')){
     const greatest=Number(input.seq);
     requireThat(Number.isSafeInteger(greatest)&&greatest>=0,'Invalid read position.');
     const at=stamp();
     const changed=run('INSERT INTO staff_receipts(message,member,delivered,read_at) SELECT id,?,?,? FROM staff_messages WHERE conversation=? AND seq<=? AND sender<>? AND deleted IS NULL ON CONFLICT(message,member) DO UPDATE SET read_at=excluded.read_at WHERE staff_receipts.read_at IS NULL',actor.id,at,at,convo.id,greatest,actor.id);
     run('UPDATE staff_notifications SET seen=? WHERE seen IS NULL AND member=? AND conversation=? AND message IN (SELECT id FROM staff_messages WHERE conversation=? AND seq<=?)',at,actor.id,convo.id,convo.id,greatest);
     return {ok:true,changed:Boolean(changed.changes)};
    }
    requireThat(path.endsWith('/message-action'),'Endpoint unavailable.',404);
    const msg=message(convo.id,String(input.id));
    requireThat(!msg.deleted,'Message was deleted.',409);
    const op=String(input.operation);
    if(op==='edit'||op==='delete'){
     requireThat(msg.sender===actor.id,'Only the author can edit or remove this message.',403);
     const updated=text(input.content,8000);
     if(op==='edit')requireThat(updated||files(msg.id).length,'Enter message text.');
     run('INSERT INTO staff_versions(message,actor,body,action,at) VALUES (?,?,?,?,?)',msg.id,actor.id,msg.content,op,stamp());
     if(op==='edit')run('UPDATE staff_messages SET content=?,edited=? WHERE id=?',updated,stamp(),msg.id);
     else{run("UPDATE staff_messages SET content='',deleted=?,pinned=0 WHERE id=?",stamp(),msg.id);run('DELETE FROM staff_notifications WHERE message=?',msg.id);}
     event(actor,op==='edit'?'MESSAGE_EDITED':'MESSAGE_DELETED',msg.id,convo.id);
    }else if(op==='pin'){
     requireThat(convo.type==='direct'||convo.admin||actor.role==='principal','Pinning requires group administrator permission.',403);
     run('UPDATE staff_messages SET pinned=1-pinned WHERE id=?',msg.id);event(actor,'MESSAGE_PIN_CHANGED',msg.id,convo.id);
    }else if(op==='bookmark'){
     if(get('SELECT 1 FROM staff_bookmarks WHERE message=? AND member=?',msg.id,actor.id))run('DELETE FROM staff_bookmarks WHERE message=? AND member=?',msg.id,actor.id);
     else run('INSERT INTO staff_bookmarks VALUES (?,?)',msg.id,actor.id);
    }else if(op==='react'){
     requireThat(emojis.includes(input.emoji),'Unsupported reaction.');
     if(get('SELECT 1 FROM staff_reactions WHERE message=? AND member=? AND emoji=?',msg.id,actor.id,input.emoji))run('DELETE FROM staff_reactions WHERE message=? AND member=? AND emoji=?',msg.id,actor.id,input.emoji);
     else run('INSERT INTO staff_reactions VALUES (?,?,?)',msg.id,actor.id,input.emoji);
    }else throw new StaffError(400,'Unknown message action.');
    return {ok:true};
   });
   if(!path.endsWith('/read')||('changed' in result&&result.changed)){
    const shared=['/staff/api/group-member','/staff/api/member','/staff/api/group','/staff/api/direct'].includes(path);
    if(!path.endsWith('/invite')&&!path.endsWith('/join-code'))notify(actor.school,shared?undefined:convo?.id,path.endsWith('/message')&&'id' in result?String(result.id):undefined);
   }
   return send(200,result);
  }catch(error){
   if(res.headersSent){res.end();return true;}
   const code=error instanceof StaffError?error.status:500;
   if(code===500)console.error('Staff communication operation failed:',error instanceof Error?error.message:'Unknown error');
   return send(code,{error:error instanceof StaffError?error.message:'Staff communication could not complete the request.'});
  }
 }
 function attachment(actor:Row,key:string){
  const file=get('SELECT a.*,m.deleted FROM staff_attachments a JOIN staff_messages m ON m.id=a.message WHERE a.id=?',key);
  return file&&!file.deleted&&visible(actor,file.conversation)?file:undefined;
 }
 function authenticatedSession(req:IncomingMessage){
  const actor=auth(cookie(req));
  return actor?{member:String(actor.id),school:String(actor.school),role:String(actor.role),name:String(actor.name)}:undefined;
 }
 return {handle,close,session:authenticatedSession,identity:(req:IncomingMessage)=>auth(cookie(req)) as {id:string;school:string;role:string}|undefined,attachment,origin:originFor};
}
