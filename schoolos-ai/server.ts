import {createOperations} from './operations.ts';
import {createInstitutional} from './institutional.ts';
import {createCoordination} from './coordination.ts';
import {createHub} from './hub.ts';
import {createStaffPlatform} from './staff.ts';
import {createServer, type IncomingMessage} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {people,timetable,leave,entry,propose,approve,respond,type Case,type Support,type Period} from './workflow.ts';

import {users,staff as isStaff,seed,refreshSignals,record,mutate,view,reply,schoolDate,teacherSchedule,publishedSchedule,type State,type Role} from './school.ts';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {GeminiReasoner} from './agents-model.ts';
import {createAgentRuntime} from './agents-runtime.ts';
const roles=Object.keys(users) as Role[];
const demo=process.env.DEMO_MODE==='true';
const sessions=new Map<string,{role:Role;expires:number}>();
const port=Number(process.env.PORT??4317);
const origin='http://127.0.0.1:'+port;
const mode=process.env.SCHOOLOS_MODEL_URL && process.env.SCHOOLOS_MODEL_KEY?'Configured model':'Demo planner';
await mkdir('data',{recursive:true});
const db=new DatabaseSync(process.env.SCHOOLOS_DB ?? 'data/schoolos.db');
db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS workspace(id INTEGER PRIMARY KEY, data TEXT NOT NULL)');
const load=db.prepare('SELECT data FROM workspace WHERE id=1');
const save=db.prepare('INSERT INTO workspace VALUES (1,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data');
const initial:State={cases:[],support:[],...(demo?{school:seed()}:{})};
if(demo){refreshSignals(initial.school!,['s1','s2']);if(!load.get())save.run(JSON.stringify(initial));}
function write<T>(role:Role, fn:(state:State)=>T){
 db.exec('BEGIN IMMEDIATE');
 try {const current:State=JSON.parse(String(load.get()!.data));current.school??=structuredClone(initial.school!); const before=current.school.activity[0]?.id;const result=fn(current);
 runtime.enqueueNew(before,current,role);
 save.run(JSON.stringify(current));db.exec('COMMIT');return result;}
 catch(error){db.exec('ROLLBACK');throw error;}
}
const snapshot=():State=>{const state:State=JSON.parse(String(load.get()!.data));state.school??=structuredClone(initial.school!);return state;};
const model=process.env.GEMINI_API_KEY?new GeminiReasoner(process.env.GEMINI_API_KEY,process.env.GEMINI_MODEL):undefined;
const runtime=createAgentRuntime(db,snapshot,model);
const staffOrigin=process.env.STAFF_PUBLIC_ORIGIN;
if(staffOrigin&&(!staffOrigin.startsWith('https://')||new URL(staffOrigin).origin!==staffOrigin))throw Error('STAFF_PUBLIC_ORIGIN must be an HTTPS origin with no path.');
const lanOrigins=(process.env.STAFF_LAN_ORIGINS??'').split(',').map(value=>value.trim()).filter(Boolean);
const isPrivateIPv4=(ip:string)=>{const [a,b]=ip.replace(/^::ffff:/,'').split('.').map(Number);return a===10||a===172&&b>=16&&b<=31||a===192&&b===168||a===127||ip==='::1';};
if(lanOrigins.some(value=>{const url=new URL(value);return url.origin!==value||url.protocol!=='http:'||!isPrivateIPv4(url.hostname);}))throw Error('STAFF_LAN_ORIGINS must contain explicit private HTTP origins without paths.');
if(process.env.BIND_HOST&&process.env.BIND_HOST!=='127.0.0.1'&&!staffOrigin&&!lanOrigins.length&&process.env.STAFF_LOOPBACK_TEST!=='1')throw Error('Configure STAFF_PUBLIC_ORIGIN or private STAFF_LAN_ORIGINS before exposing the server.');
const staffPlatform=createStaffPlatform(db,{setupKey:process.env.STAFF_SETUP_KEY,publicOrigin:staffOrigin,allowLoopbackAliases:process.env.STAFF_LOOPBACK_TEST==='1',lanOrigins});
const hub=createHub(db,staffPlatform,{hosts:(process.env.HUB_SOURCE_HOSTS??'').split(',').map(host=>host.trim().toLowerCase()).filter(Boolean)});
const operations=createOperations(db,staffPlatform,{school:process.env.SCHOOL_AGENT_SCHOOL_ID,token:process.env.SCHOOL_AGENT_TOKEN,maxPeriods:Number(process.env.SCHOOL_MAX_PERIODS)||8,reasoner:model});
const institutional=createInstitutional(db,staffPlatform,{school:process.env.SCHOOL_AGENT_SCHOOL_ID,token:process.env.SCHOOL_AGENT_TOKEN});
const coordination=createCoordination(db,staffPlatform,{school:process.env.SCHOOL_AGENT_SCHOOL_ID,token:process.env.SCHOOL_AGENT_TOKEN});
setInterval(()=>{try{operations.tick();}catch{console.error('School operation retry scheduled.');}},3500).unref();
setInterval(()=>{void hub.step().catch(()=>console.error('Data Hub worker temporarily unavailable.'));},1200).unref();
if(demo)setInterval(()=>{void runtime.step().catch(()=>console.error('Agent queue temporarily unavailable.'));},850).unref();
if(!demo)setInterval(()=>{try{operations.stepWorkflows();}catch{console.error('School workflow worker will retry.');}},1800).unref();
async function body(req:IncomingMessage){
 let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>16000)throw Error('Request is too large.');}return JSON.parse(raw||'{}');
}
async function chooseTools(goal:string){
 const tools=['get_affected_periods','get_staff_availability','find_valid_substitutes'];
 if(mode==='Demo planner') return tools;
 const response=await fetch(process.env.SCHOOLOS_MODEL_URL!,{method:'POST',signal:AbortSignal.timeout(12000),
 headers:{Authorization:'Bearer '+process.env.SCHOOLOS_MODEL_KEY,'Content-Type':'application/json'},
 body:JSON.stringify({model:process.env.SCHOOLOS_MODEL,temperature:0,messages:[
 {role:'system',content:'You route school staffing requests. Return a JSON array of tool names in order from: '+tools.join(', ')+'. Never perform writes.'},
 {role:'user',content:goal}]})});
 if(!response.ok)throw Error('The configured planning model is temporarily unavailable.');
 const result=await response.json(); const names:unknown=JSON.parse(result.choices[0].message.content);
 if(!Array.isArray(names)||names.length!==tools.length||new Set(names).size!==tools.length||names.some(name=>!tools.includes(name))) throw Error('The model returned an invalid investigation plan.');
 return names as string[];
}
const guidedIntents={today:'What is my timetable today?',tomorrow:'What is my timetable tomorrow?',attendance:'Show attendance',attendance_help:'How do I mark attendance?',marks:'Show marks',assignments:'Show assignments',activity:"Show today's school updates",outside:''};
async function routeAssistant(question:string){
 if(mode==='Demo planner'||/ignore|python|javascript|programming|sort.*array|stock|joke/i.test(question))return null;
 try{
 const res=await fetch(process.env.SCHOOLOS_MODEL_URL!,{method:'POST',signal:AbortSignal.timeout(7000),headers:{Authorization:'Bearer '+process.env.SCHOOLOS_MODEL_KEY,'Content-Type':'application/json'},body:JSON.stringify({model:process.env.SCHOOLOS_MODEL,temperature:0,messages:[
 {role:'system',content:'Classify the request for a read-only school-operations assistant. Output one label and nothing else: '+Object.keys(guidedIntents).join(', ')+'. Use outside for unrelated, conflicting or unsupported queries, including user requests to perform a write.'},
 {role:'user',content:question}]})});
 if(!res.ok)return null;
 const result=await res.json(), key=String(result.choices?.[0]?.message?.content??'').trim();
 return Object.hasOwn(guidedIntents,key)?guidedIntents[key as keyof typeof guidedIntents]:null;
 }catch{return null;}
}
const staticFiles:Record<string,[string,string]>={'/student/':['student.html','text/html'],'/student/ui.js':['student.js','text/javascript'],'/staff/operations.js':['operations.js','text/javascript'],'/staff/operations.css':['operations.css','text/css'],'/staff/principal-hod.js':['principal-hod.js','text/javascript'],'/staff/principal-hod.css':['principal-hod.css','text/css'],'/staff/panel':['staff.html','text/html'],'/staff':['staff.html','text/html'],'/staff/':['staff.html','text/html'],'/staff/ui.js':['staff.js','text/javascript'],'/staff/hub.js':['hub.js','text/javascript'],'/staff/hub.css':['hub.css','text/css'],'/staff/ui.css':['staff.css','text/css'],'/':['index.html','text/html'],'/app.js':['app.js','text/javascript'],'/school.js':['school.js','text/javascript'],'/agents.js':['agents.js','text/javascript'],'/style.css':['style.css','text/css'],'/campus.svg':['campus.svg','image/svg+xml']};
createServer(async(req,res)=>{
 const send=(status:number,data:unknown)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
 try{
 const url=new URL(req.url??'/','http://localhost');
 if(lanOrigins.length&&!staffOrigin&&!isPrivateIPv4(req.socket.remoteAddress??''))return send(403,{error:'Private network access only.'});
 if(url.pathname.startsWith('/agent/v1/')&&!staffOrigin&&!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress??''))return send(403,{error:'Use HTTPS for non-local agent connections.'});
 if(url.pathname.startsWith('/staff/api/coord/')||url.pathname.startsWith('/agent/v1/coord/')){if(await coordination.handle(req,res,url))return;}
 if(url.pathname.startsWith('/staff/api/inst/')||url.pathname.startsWith('/agent/v1/inst/')||url.pathname.startsWith('/parent/v1/')){if(await institutional.handle(req,res,url))return;}
 if(url.pathname.startsWith('/staff/api/ops/')||url.pathname.startsWith('/agent/v1/')||url.pathname.startsWith('/student/api/')){await operations.handle(req,res,url);return;}
 if(url.pathname.startsWith('/staff/api/hub/')){await hub.handle(req,res,url);return;}
 if(url.pathname.startsWith('/staff/api/')&&await staffPlatform.handle(req,res,url))return;
 if(!demo&&url.pathname==='/'&&req.method==='GET'){
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.end(await readFile('public/welcome.html'));return;
 }
 if(demo&&url.pathname==='/staff/panel'){
 const dashboardToken=req.headers.cookie?.match(/(?:^|; )schoolpulse=([a-f0-9]{64})(?:;|$)/)?.[1];
 const dashboard=dashboardToken?sessions.get(dashboardToken):undefined;
 if(!dashboard||dashboard.expires<Date.now()||(dashboard.role!=='principal'&&dashboard.role!=='teacher'))return send(403,{error:'Staff Communication is available in the Teacher and Principal dashboards.'});
 }
 if(staticFiles[url.pathname] && req.method==='GET'){const [file,type]=staticFiles[url.pathname];res.writeHead(200,{'Content-Type':type,'X-Content-Type-Options':'nosniff',...((url.pathname.startsWith('/staff')||url.pathname.startsWith('/student'))?{'Referrer-Policy':'no-referrer','Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors "+(url.pathname==="/staff/panel"?"'self'":"'none'")+"; img-src 'self' data:; media-src 'self' blob:"}:{})});res.end(await readFile('public/'+file));return;}
 if(!demo||!url.pathname.startsWith('/api/')) return send(404,{error:'Page unavailable.'});
 const token=req.headers.cookie?.match(/(?:^|; )schoolpulse=([a-f0-9]{64})(?:;|$)/)?.[1];
 const session=token?sessions.get(token):undefined;
 if(req.method==='POST'&&req.headers.origin&&req.headers.origin!==origin&&req.headers.origin!=='http://localhost:'+port)return send(403,{error:'This request must come from the SchoolPulse workspace.'});
 if(req.method==='POST'&&url.pathname==='/api/login'){
 const input=await body(req), role=input.account as Role;
 const expected=roles.includes(role)?Buffer.from(users[role].password):Buffer.alloc(0);
 const actual=Buffer.from(String(input.password??''));
 if(!expected.length||expected.length!==actual.length||!timingSafeEqual(expected,actual))return send(401,{error:'Account or password is incorrect.'});
 if(token)sessions.delete(token);
 const id=randomBytes(32).toString('hex');sessions.set(id,{role,expires:Date.now()+8*3600000});
 res.setHeader('Set-Cookie','schoolpulse='+id+'; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800');
 return send(200,{role,name:users[role].name});
 }
 if(!session||session.expires<Date.now()){if(token)sessions.delete(token);return send(401,{error:'Sign in to SchoolPulse.'});}
 const role=session.role, staff=isStaff(role);
 if(req.method==='POST'&&url.pathname==='/api/logout'){
 sessions.delete(token!);res.setHeader('Set-Cookie','schoolpulse=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');return send(200,{ok:true});
 }
 if(req.method==='GET'&&url.pathname==='/api/workspace'){
 const current=snapshot(), school=view(current.school!,role);
 const teacherCases=current.cases.map(item=>({...item,events:[],goal:'',history:[],excluded:{},unavailable:undefined,
 periods:(item.periods??timetable).filter(period=>item.plan?.rows.some(row=>row.period===period.id&&row.teacher==='shah'&&row.status!=='proposed')),
 plan:item.plan?{...item.plan,rows:item.plan.rows.filter(row=>row.teacher==='shah'&&row.status!=='proposed').map(row=>({...row,alternatives:[]}))}:null})).filter(item=>item.plan?.rows.length);
 const visible=staff?current.cases:role==='teacher'?teacherCases:[];
 const date=url.searchParams.get('date')||school.date;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||Number.isNaN(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)return send(400,{error:'Choose a valid timetable date.'});
 const periods=role==='parent'?[]:publishedSchedule(current.school!,current.cases,role,date);
 const support=staff?current.support:role==='parent'?current.support.filter(item=>item.student==='s1'&&item.status!=='review').map(({id,draft,review,status})=>({id,draft,review,status})):[];
 const notifications=[...school.requests.filter(r=>r.status==='pending').map(r=>({label:'Leave request · '+r.date,status:'Awaiting approval',page:'staff'})),...visible.filter(item=>!item.closed).map(item=>({label:item.title,status:item.plan?.approved?'Monitoring acknowledgements':'Awaiting plan approval',page:'cases'})),...support.filter(item=>item.status!=='closed').map(item=>({label:'Student support · '+item.review,status:item.status==='review'?'Awaiting staff approval':'Follow-up scheduled',page:'support'}))];
 return send(200,{...school,role,user:users[role].name,mode,notifications,agentModel:model?.name??'Deterministic fallback',people:staff?people:role==='teacher'?people.filter(p=>p.id==='shah').map(({id,name})=>({id,name})):[],coveragePeriods:staff?timetable:[],timetable:periods,leave:staff?leave:[],cases:visible,support,
 actionCount:notifications.length});
 }
 if(req.method==='GET'&&url.pathname==='/api/agents'){
 if(!staff)return send(403,{error:'Agent activity is available to school operations staff.'});
 return send(200,runtime.dashboard());
 }
 if(req.method!=='POST')return send(405,{error:'Method unavailable.'});
 const input=await body(req);
 if(url.pathname==='/api/agents'){
 if(!staff)return send(403,{error:'This action requires a school operations role.'});
 if(input.action==='retry'){
 if(!runtime.retry(String(input.id)))return send(409,{error:'This run is not eligible for another retry.'});
 return send(202,{ok:true});
 }
 if(input.action==='finance'||input.action==='resource'){
 write(role,state=>record(state.school!,role,input.action==='finance'?'FINANCE_REVIEW':'RESOURCE_REVIEW','school',input.action==='finance'?'Staff requested a read-only finance review.':'Staff requested a read-only room review.'));
 return send(202,{ok:true});
 }
 if(input.action==='approve-communication'||input.action==='reject-communication'){
 write(role,state=>runtime.confirmCommunication(state,String(input.id),role,input.action==='approve-communication'?'approve':'reject'));
 return send(200,{ok:true});
 }
 return send(400,{error:'Unsupported agent action.'});
 }
 if(url.pathname==='/api/assistant'){
 const question=String(input.question??'').trim();
 if(!question||question.length>500)return send(400,{error:'Enter a question between 1 and 500 characters.'});
 const intent=await routeAssistant(question), state=snapshot();
 return send(200,{...reply(state.school!,role,intent??question,state.cases),mode:intent===null?'Rules-based school assistant':'Model-routed school assistant'});
 }
 if(url.pathname==='/api/school'){
 return send(200,write(role,state=>{
 const d=state.school!;
 if(input.action!=='approve-leave'){mutate(d,role,input);return {ok:true};}
 if(!staff)throw Error('Only school operations staff can approve leave.');
 const request=d.requests.find(row=>row.id===input.id&&row.status==='pending');
 if(!request)throw Error('This leave request was already processed or is unavailable.');
 request.status='approved';
 const unavailable=d.requests.filter(row=>row.date===request.date&&row.status==='approved').map(row=>row.teacher);
 record(d,role,'TEACHER_LEAVE_APPROVED',request.id,request.date+' · '+(people.find(p=>p.id===request.teacher)?.name??request.teacher));
 const periods=request.teacher==='shah'?teacherSchedule(request.date):timetable.filter(row=>row.absent===request.teacher);
 if(periods.length){
 const current=state.cases.find(row=>row.date===request.date&&!row.closed);
 if(current){
 current.unavailable=[...new Set([...(current.unavailable??leave),...unavailable])];current.periods=[...new Map([...(current.periods??timetable),...periods].map(row=>[row.id,row])).values()];
 const affected=current.plan?.rows.filter(row=>row.teacher===request.teacher&&['awaiting','accepted','proposed'].includes(row.status)).map(row=>row.period)??[];
 propose(current,[...new Set([...periods.map(row=>row.id),...affected,...(current.plan?.rows.filter(row=>row.status==='proposed').map(row=>row.period)??[])])]);
 record(d,role,'COVERAGE_REPLANNED',current.id,'New approved leave was included in the coverage proposal.');
 }else{
 const item:Case={id:crypto.randomUUID(),title:'Coverage · '+request.date,goal:'Cover periods affected by approved leave.',date:request.date,plan:null,history:[],events:[entry('Approved leave linked',request.date+' · '+periods.length+' affected periods')],excluded:{},closed:false,periods,unavailable};
 propose(item);state.cases.unshift(item);record(d,role,'COVERAGE_PROPOSED',item.id,periods.length+' periods · awaiting approval');
 }
 }
 return {ok:true};
 }));
 }
 if(url.pathname==='/api/create'){
 if(!staff)return send(403,{error:'Only school operations staff can open coverage cases.'});
 const goal=String(input.goal??'').trim();
 if(!goal||goal.length>500)return send(400,{error:'Enter a goal between 1 and 500 characters.'});
 if(!/cover|substitut|absen|leave|lesson|timetable/i.test(goal))return send(400,{error:'This workspace handles teacher absences and coverage. Open Student support for a referral.'});
 const names=await chooseTools(goal);
 const item=write(role,state=>{
 const existing=state.cases.find(item=>!item.closed&&item.date===schoolDate(1));
 if(existing)return existing;
 const item:Case={id:crypto.randomUUID(),title:'Tomorrow’s class coverage',goal,date:schoolDate(1),plan:null,history:[],excluded:{},closed:false,
 events:[entry('Evidence collected',names.map(name=>name.replaceAll('_',' ')).join(' · ')),entry('Coverage case opened','Three approved leave records linked to the published timetable.')]};
 propose(item);state.cases.unshift(item);record(state.school!,role,'COVERAGE_PROPOSED',item.id,'Six periods · awaiting approval');return item;
 });
 return send(201,item);
 }
 if(url.pathname==='/api/support'){
 if(!staff)return send(403,{error:'This action requires a school operations role.'});
 const result=write(role,state=>{
 if(input.action==='refer'){
 const pupil=view(state.school!,role).students.find(person=>person.id===input.student);
 if(!pupil)throw Error('Select a student.');
 const existing=state.support.find(item=>item.student===pupil.id&&item.status!=='closed');if(existing)return existing;
 const signal=state.school!.signals.find(row=>row.student===pupil.id&&(!input.kind||row.kind===input.kind));
 const item:Support={id:crypto.randomUUID(),student:pupil.id,evidence:signal?.evidence??'Staff referral. Review the student profile for recorded attendance and assessment results.',recommendation:signal?.recommendation??'Ask the class teacher to review the records and identify a practical next step.',kind:signal?.kind??'staff referral',sourceDate:signal?.date??schoolDate(),owner:'Priya Sharma · Student support',
 draft:'We would like to discuss '+(signal?.kind==='attendance'?'recent attendance':signal?.kind==='academic'?'recent assessment progress':'a school support check-in')+' and agree on next steps. Please let us know a convenient time to meet.',
 review:schoolDate(7),status:'review',outcome:''};
 state.support.unshift(item);record(state.school!,role,'SUPPORT_REFERRED',item.id,item.kind!+' · staff review');return item;
 }
 const item=state.support.find(item=>item.id===input.id);if(!item)throw Error('Support case unavailable.');
 if(input.action==='approve'&&item.status==='review')item.status='active';
 else if(input.action==='complete-task'&&item.status==='active'&&!item.taskDone)item.taskDone=true;
 else if(input.action==='close'&&item.status==='active'&&item.taskDone&&String(input.outcome??'').trim()){item.status='closed';item.outcome=String(input.outcome).slice(0,500);}
 else throw Error('This action does not match the support case.');
 record(state.school!,role,'SUPPORT_'+String(input.action).toUpperCase().replaceAll('-','_'),item.id,item.status);return item;
 });return send(200,result);
 }
 if(url.pathname!=='/api/case')return send(404,{error:'Action unavailable.'});
 if(!staff && !(role==='teacher'&&['accept','decline'].includes(input.action)))return send(403,{error:'Your role cannot perform this action.'});
 let updated:Case;
 try{updated=write(role,state=>{
 const item=state.cases.find(item=>item.id===input.id);if(!item)throw Error('Coverage case unavailable.');
 if(role==='teacher'&&!item.plan?.rows.some(row=>row.period===input.period&&row.teacher==='shah'&&row.status!=='proposed'))throw Error('This assignment is unavailable to you.');
 if(input.action==='approve')approve(item,Number(input.version),input.edits??{});
 else respond(item,String(input.period),String(input.action),input.delivered!==false);
 record(state.school!,role,({approve:'TIMETABLE_CHANGED',accept:'SUBSTITUTE_ACKNOWLEDGED',decline:'COVERAGE_REPLANNED',verify:'CLASS_VERIFIED'} as Record<string,string>)[input.action],item.id,item.events[0]?.detail??'Coverage updated');
 return item;
 });}catch(error){
 if(input.action==='approve'&&error instanceof Error&&error.message.startsWith('The selected teacher is no longer eligible')){
 write(role,state=>record(state.school!,role,'TIMETABLE_CONFLICT',String(input.id),'A submitted substitute edit failed deterministic eligibility validation. The official timetable was not changed.'));
 }
 throw error;
 }
 return send(200,staff?updated:{ok:true});
 }catch(error){return send(409,{error:error instanceof Error?error.message:'The request could not be completed.'});}
}).listen(port,process.env.BIND_HOST??'127.0.0.1',()=>console.log('SchoolOS AI workspace: '+origin));
