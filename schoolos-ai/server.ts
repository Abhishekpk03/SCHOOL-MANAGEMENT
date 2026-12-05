import {createOperations} from './operations.ts';
import {createInstitutional} from './institutional.ts';
import {createCoordination} from './coordination.ts';
import {createCoordinationAgent} from './coordination-agent.ts';
import {DEMO_ACCOUNTS, seedDemoWorkspace} from './demo-seed.ts';
import {databasePath} from './local-database.ts';
import {createHub} from './hub.ts';
import {createStaffPlatform} from './staff.ts';
import {createServer, type IncomingMessage, type ServerResponse} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {people,timetable,leave,entry,propose,approve,respond,type Case,type Support,type Period} from './workflow.ts';

import {users,staff as isStaff,seed,refreshSignals,record,mutate,view,reply,schoolDate,teacherSchedule,publishedSchedule,type State,type Role} from './school.ts';
import {GeminiReasoner,geminiFailure} from './agents-model.ts';
import {createAgentRuntime} from './agents-runtime.ts';
import {checkOrigin, createSessions, devParentLogin, fields, json as body, object, otpLifetime, RequestError, secretMatches, sessionCookie, staffPassword, string} from './auth.ts';
import {createParentStore} from './parent-store.ts';
import {createParentRecords, date as portalDate, type Attachment} from './parent-records.ts';
import {createParentService, uploadLimit} from './parent-service.ts';
import {answerParent} from './parent-assistant.ts';
const roles=['teacher','coordinator','principal'] as const;
const sessionTtl=8*3600000;
const demoOtp='123456';
const parentLoginError='Mobile number or verification code is incorrect, or the account is inactive.';
const unavailableDemoAccount='This demo parent account is unavailable. Select an active account.';
const demo=process.env.DEMO_MODE==='true'||(import.meta.main&&process.argv.includes('--demo'));
if(demo&&process.env.BIND_HOST&&process.env.BIND_HOST!=='127.0.0.1')throw Error('The ClassWeave demo requires 127.0.0.1.');
const sessions=createSessions(sessionTtl);
setInterval(sessions.prune,60000).unref();
const port=Number(process.env.PORT??(demo?4327:4317));
const origin='http://127.0.0.1:'+port;
const configuredOrigin=process.env.SCHOOLOS_ORIGIN;
// The standalone server is a localhost demo. Respect an explicit runtime mode or deployment origin.
if(import.meta.main&&!process.env.NODE_ENV&&(!configuredOrigin||configuredOrigin===origin||configuredOrigin==='http://localhost:'+port)){
 process.env.NODE_ENV='development';
}
const legacyModel=Boolean(process.env.SCHOOLOS_MODEL_URL && process.env.SCHOOLOS_MODEL_KEY);
await mkdir('data',{recursive:true});
const db=new DatabaseSync(await databasePath(process.env.SCHOOLOS_DB,demo&&import.meta.main));
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS workspace(id INTEGER PRIMARY KEY, data TEXT NOT NULL)');
const load=db.prepare('SELECT data FROM workspace WHERE id=1');
const save=db.prepare('INSERT INTO workspace VALUES (1,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data');
const parents=demo?createParentStore(db):undefined;
const initial:State={cases:[],support:[],...(demo?{school:seed()}:{})};
if(demo){
 refreshSignals(initial.school!,['s1','s2']);
 if(!load.get())save.run(JSON.stringify(initial));
}
function write<T>(role:Role, fn:(state:State)=>T){
 db.exec('BEGIN IMMEDIATE');
 try {const current:State=JSON.parse(String(load.get()!.data));current.school??=structuredClone(initial.school!); const before=current.school.activity[0]?.id;const result=fn(current);
 runtime.enqueueNew(before,current,role);
 save.run(JSON.stringify(current));db.exec('COMMIT');return result;}
 catch(error){db.exec('ROLLBACK');throw error;}
}
const snapshot=():State=>{const state:State=JSON.parse(String(load.get()!.data));state.school??=structuredClone(initial.school!);return state;};
const geminiKey=process.env.GEMINI_API_KEY?.trim();
let model:GeminiReasoner|undefined;
let modelError:string|undefined;
if(geminiKey){
 try{model=new GeminiReasoner(geminiKey,process.env.GEMINI_MODEL);}
 catch(error){modelError=geminiFailure(error);console.warn('Gemini configuration failed: '+modelError);}
}
const runtime=createAgentRuntime(db,snapshot,model);
const mode=model?.name??(legacyModel?'Configured alternate model':'Rule-based planner');
const family=demo?createParentService(createParentRecords(db),snapshot,write):undefined;
const staffOrigin=process.env.STAFF_PUBLIC_ORIGIN;
if(staffOrigin&&(!staffOrigin.startsWith('https://')||new URL(staffOrigin).origin!==staffOrigin))throw Error('STAFF_PUBLIC_ORIGIN must be an HTTPS origin with no path.');
const lanOrigins=(process.env.STAFF_LAN_ORIGINS??'').split(',').map(value=>value.trim()).filter(Boolean);
const isPrivateIPv4=(ip:string)=>{const [a,b]=ip.replace(/^::ffff:/,'').split('.').map(Number);return a===10||a===172&&b>=16&&b<=31||a===192&&b===168||a===127||ip==='::1';};
if(lanOrigins.some(value=>{const url=new URL(value);return url.origin!==value||url.protocol!=='http:'||!isPrivateIPv4(url.hostname);}))throw Error('STAFF_LAN_ORIGINS must contain explicit private HTTP origins without paths.');
if(process.env.BIND_HOST&&process.env.BIND_HOST!=='127.0.0.1'&&!staffOrigin&&!lanOrigins.length&&process.env.STAFF_LOOPBACK_TEST!=='1')throw Error('Configure STAFF_PUBLIC_ORIGIN or private STAFF_LAN_ORIGINS before exposing the server.');
const hasStaffSchool=Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='staff_schools'").get())&&Boolean(db.prepare('SELECT 1 FROM staff_schools LIMIT 1').get());
const generatedSetupKey=import.meta.main&&demo&&!hasStaffSchool&&!process.env.STAFF_SETUP_KEY?randomBytes(24).toString('base64url'):undefined;
if(generatedSetupKey)console.log('First principal setup code (local use only): '+generatedSetupKey);
const staffPlatform=createStaffPlatform(db,{setupKey:process.env.STAFF_SETUP_KEY||generatedSetupKey,publicOrigin:staffOrigin,allowLoopbackAliases:process.env.STAFF_LOOPBACK_TEST==='1',lanOrigins,demo});
const hub=createHub(db,staffPlatform,{reasoner:demo||process.env.HUB_GEMINI_SCHEMA==='true'?model:undefined,hosts:(process.env.HUB_SOURCE_HOSTS??'').split(',').map(host=>host.trim().toLowerCase()).filter(Boolean)});
const externalMode=!demo||process.env.SCHOOL_AGENT_MODE==='external';
const agentScope=externalMode?{school:process.env.SCHOOL_AGENT_SCHOOL_ID,token:process.env.SCHOOL_AGENT_TOKEN}:{};
const operations=createOperations(db,staffPlatform,{...agentScope,localStudyEvents:demo,maxPeriods:Number(process.env.SCHOOL_MAX_PERIODS)||8,reasoner:model,providerStatus:()=>model?.status()??{state:modelError?'error':'missing-key',lastError:modelError},demo});
const institutional=createInstitutional(db,staffPlatform,{...agentScope,parentToken:externalMode?process.env.PARENT_INTEGRATION_TOKEN:undefined});
const coordination=createCoordination(db,staffPlatform,agentScope);
if(demo)seedDemoWorkspace(db);
const coordinationAgent=createCoordinationAgent(db,model);
const operationsTimer=setInterval(()=>{try{operations.tick();}catch{console.error('School operation retry scheduled.');}},3500).unref();
const hubTimer=setInterval(()=>{void hub.step().catch(()=>console.error('Data Hub worker temporarily unavailable.'));},1200).unref();
const workflowTimer=setInterval(()=>{try{operations.stepWorkflows();coordination.stepReviews();}catch{console.error('School workflow worker will retry.');}},1800).unref();
const coordinationTimer=setInterval(()=>{void coordinationAgent.step().catch(()=>console.error('Coordination specialist queue will retry.'));},2500).unref();
const studyTimer=setInterval(()=>{void operations.stepStudyPlans().catch(()=>console.error('Study planning worker will retry.'));void operations.stepCoverage().catch(()=>console.error('Coverage worker will retry.'));void operations.stepStudentCommands().catch(()=>console.error('Student command worker will retry.'));},1800).unref();
const attachmentBodyLimit=Math.ceil(uploadLimit/3)*4+16000;
const demoTimer=demo?setInterval(()=>{void runtime.step().catch(()=>console.error('Agent queue temporarily unavailable.'));},850).unref():undefined;
async function chooseTools(goal:string){
 const tools=['get_affected_periods','get_staff_availability','find_valid_substitutes'];
 if(model){
  try{
   const output=await model.generate({
    instructions:'Select the order of the three allowed read-only coverage tools. Include each exactly once.',
    context:{tools},schema:{type:'array',items:{type:'string',enum:tools}}
   });
   if(Array.isArray(output)&&output.length===tools.length&&new Set(output).size===tools.length&&output.every(tool=>tools.includes(tool)))return output as string[];
  }catch(error){console.warn('Coverage investigation uses rule-based tool order: '+geminiFailure(error));}
  return tools;
 }
 if(!legacyModel) return tools;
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
 if(/ignore|python|javascript|programming|sort.*array|stock|joke/i.test(question))return null;
 try{
 if(model){
  const words=question.toLowerCase().match(/\b(?:today|tomorrow|timetable|schedule|attendance|mark|marks|assignment|assignments|updates|help)\b/g)??[];
  if(!words.length)return null;
  const result=await model.generate({instructions:'Classify generic school-assistant keywords. Use outside if unsupported.',context:words,
   schema:{type:'object',required:['intent'],properties:{intent:{type:'string',enum:Object.keys(guidedIntents)}}}}) as {intent?: string};
  return result.intent&&Object.hasOwn(guidedIntents,result.intent)?guidedIntents[result.intent as keyof typeof guidedIntents]:null;
 }
 if(!legacyModel)return null;
 const res=await fetch(process.env.SCHOOLOS_MODEL_URL!,{method:'POST',signal:AbortSignal.timeout(7000),headers:{Authorization:'Bearer '+process.env.SCHOOLOS_MODEL_KEY,'Content-Type':'application/json'},body:JSON.stringify({model:process.env.SCHOOLOS_MODEL,temperature:0,messages:[
 {role:'system',content:'Classify the request for a read-only school-operations assistant. Output one label and nothing else: '+Object.keys(guidedIntents).join(', ')+'. Use outside for unrelated, conflicting or unsupported queries, including user requests to perform a write.'},
 {role:'user',content:question}]})});
 if(!res.ok)return null;
 const result=await res.json(), key=String(result.choices?.[0]?.message?.content??'').trim();
 return Object.hasOwn(guidedIntents,key)?guidedIntents[key as keyof typeof guidedIntents]:null;
 }catch{return null;}
}
const staticFiles:Record<string,[string,string]>={'/review-dialog.js':['review-dialog.js','text/javascript'],'/review-dialog.css':['review-dialog.css','text/css'],'/student/':['student.html','text/html'],'/student/ui.js':['student.js','text/javascript'],'/staff/operations.js':['operations.js','text/javascript'],'/staff/operations.css':['operations.css','text/css'],'/staff/principal-hod.js':['principal-hod.js','text/javascript'],'/staff/principal-hod.css':['principal-hod.css','text/css'],'/staff/panel':['staff.html','text/html'],'/staff':['staff.html','text/html'],'/staff/':['staff.html','text/html'],'/staff/ui.js':['staff.js','text/javascript'],'/staff/hub.js':['hub.js','text/javascript'],'/staff/hub.css':['hub.css','text/css'],'/staff/ui.css':['staff.css','text/css'],'/':['index.html','text/html'],'/demo/':['index.html','text/html'],'/app.js':['app.js','text/javascript'],'/school.js':['school.js','text/javascript'],'/agents.js':['agents.js','text/javascript'],'/style.css':['style.css','text/css'],
 '/parent.css':['parent.css','text/css'],'/parent.js':['parent.js','text/javascript'],
 '/parent-ui.js':['parent-ui.js','text/javascript'],'/sign-in.js':['sign-in.js','text/javascript'],'/family.js':['family.js','text/javascript'],'/campus.svg':['campus.svg','image/svg+xml']};
export async function handleRequest(req:IncomingMessage,res:ServerResponse){
 res.setHeader('X-Content-Type-Options','nosniff');
 res.setHeader('Referrer-Policy','same-origin');
 res.setHeader('X-Frame-Options','DENY');
 res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; form-action 'self'; base-uri 'self'");
 const send=(status:number,data:unknown)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
 const sendFile=({ name, mime, bytes }: Pick<Attachment,'name'|'mime'|'bytes'>)=>{
   res.writeHead(200,{'Cache-Control':'no-store','Content-Type':mime,
     'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(name),'Content-Length':bytes.length});
   res.end(bytes);
 };
 try{
 const url=new URL(req.url??'/','http://localhost');
 if(lanOrigins.length&&!staffOrigin&&!isPrivateIPv4(req.socket.remoteAddress??''))return send(403,{error:'Private network access only.'});
 if((url.pathname.startsWith('/agent/v1/')||url.pathname.startsWith('/parent/v1/'))&&!staffOrigin&&!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress??''))return send(403,{error:'Use HTTPS for non-local agent connections.'});
 if(url.pathname.startsWith('/staff/api/coord/')||url.pathname.startsWith('/agent/v1/coord/')){if(await coordination.handle(req,res,url))return;}
 if(url.pathname.startsWith('/staff/api/inst/')||url.pathname.startsWith('/agent/v1/inst/')||url.pathname.startsWith('/parent/v1/')){if(await institutional.handle(req,res,url))return;}
 if(url.pathname.startsWith('/staff/api/ops/')||url.pathname.startsWith('/agent/v1/')||url.pathname.startsWith('/student/api/')){await operations.handle(req,res,url);return;}
 if(url.pathname.startsWith('/staff/api/hub/')){await hub.handle(req,res,url);return;}
 if(url.pathname.startsWith('/staff/api/')&&await staffPlatform.handle(req,res,url))return;
 if(req.method==='GET'&&url.pathname==='/'&&demo&&url.searchParams.get('account')==='parent'){
  res.writeHead(302,{Location:'/parent/'+(url.searchParams.get('signin')==='1'?'?signin=1':'')});return res.end();
 }
 if((url.pathname==='/workspaces'||url.pathname==='/')&&req.method==='GET'){
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  const welcome=await readFile('public/welcome.html','utf8');
  res.end(welcome
   .replaceAll('<!-- demo-principal -->',demo?'<a class="demo-btn" href="/staff/?role=principal&demo=1">Demo Access</a>':'')
   .replaceAll('<!-- demo-hod -->',demo?'<a class="demo-btn" href="/staff/?role=hod&demo=1">Demo Access</a>':'')
   .replaceAll('<!-- demo-teacher -->',demo?'<a class="demo-btn" href="/staff/?role=teacher&demo=1">Demo Access</a>':'')
   .replaceAll('<!-- demo-student -->',demo?'<a class="demo-btn" href="/student/?demo=1">Demo Access</a>':'')
   .replaceAll('<!-- demo-parent -->',demo?'<a class="demo-btn" href="/parent/?demo=1">Demo Access</a>':'')
   .replace('<!-- parent-entry -->',demo?'<article class="card"><div class="card-head"><span class="icon" aria-hidden="true">👪</span><h2>Parent Workspace</h2></div><p class="desc">Follow your child’s attendance, marks, assignments, fees, and teacher updates.</p><ul class="resp"><li>Child academic progress &amp; attendance</li><li>Fee status &amp; school announcements</li><li>Teacher messages &amp; appointments</li></ul><div class="actions"><a class="enter-btn" href="/parent/">Enter Workspace</a>'+(demo?'<a class="demo-btn" href="/parent/?demo=1">Demo Access</a>':'')+'</div></article>':'')
   .replace('<!-- practice-entry -->',demo?'<p class="practice"><a href="/demo/?signin=1">Legacy practice accounts &amp; OTP sandbox</a></p>':''));return;
 }
 if(url.pathname.startsWith('/staff')||url.pathname.startsWith('/student')||url.pathname.startsWith('/review-dialog.')){
 if(staticFiles[url.pathname] && req.method==='GET'){const [file,type]=staticFiles[url.pathname];res.writeHead(200,{'Content-Type':type,'X-Content-Type-Options':'nosniff',...((url.pathname.startsWith('/staff')||url.pathname.startsWith('/student'))?{'Referrer-Policy':'no-referrer','Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors "+(url.pathname==="/staff/panel"?"'self'":"'none'")+"; img-src 'self' data:; media-src 'self' blob:"}:{})});res.end(await readFile('public/'+file));return;}
 }
 if(!demo||!parents||!family)return send(404,{error:'Page unavailable.'});
 const asset=staticFiles[url.pathname==='/parent/'?'/demo/':url.pathname];
 if(asset&&req.method==='GET'){
   const [file,type]=asset;
   const content=await readFile('public/'+file);
   res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-cache'});
   return res.end(content);
 }
 if(!url.pathname.startsWith('/api/')) return send(404,{error:'Page unavailable.'});
 const token=req.headers.cookie?.match(/(?:^|;\s*)schoolpulse=([a-f0-9]{64})(?:;|$)/)?.[1];
 if(req.method!=='GET'&&req.method!=='HEAD')checkOrigin(req);
 if(req.method==='GET'&&url.pathname==='/api/login-options'){
   const parentDemo=devParentLogin();
   const demoPasswords=parentDemo?Object.fromEntries(roles
     .filter(role=>process.env['SCHOOLOS_'+role.toUpperCase()+'_PASSWORD']===undefined)
     .map(role=>[role,users[role].password])):undefined;
   return send(200,{parentDemo,demoPasswords});
 }
 if(req.method==='GET'&&url.pathname==='/api/parent-demo-credentials'){
   if(!devParentLogin())return send(403,{error:'Parent sign-in is unavailable in this environment.'});
   return send(200,{accounts:DEMO_ACCOUNTS.filter(a=>a.role==='parent')});
 }
 if(req.method==='GET'&&url.pathname==='/api/parent-demo-accounts'){
   if(!devParentLogin())return send(403,{error:'Parent sign-in is unavailable in this environment.'});
   checkOrigin(req);
   return send(200,{accounts:parents.demoAccounts()});
 }
 const otpToken=req.headers.cookie?.match(/(?:^|;\s*)schoolpulse_otp=([a-f0-9]{64})(?:;|$)/)?.[1];
 if(req.method==='POST'&&url.pathname==='/api/parent-otp'){
   if(!devParentLogin())return send(403,{error:'Parent sign-in is unavailable in this environment.'});
   const input=await body(req);
   const byId=Object.hasOwn(input,'parentId');
   fields(input,byId?['parentId']:['mobile']);
   const selected=byId?parents.demoAccount(string(input.parentId,'demo parent account',64)):undefined;
   const mobile=selected?.mobile??(typeof input.mobile==='string'?input.mobile.trim():'');
   if(!byId&&!/^\d{10}$/.test(mobile))return send(400,{error:'Enter your 10-digit registered mobile number.'});
   sessions.allowLogin(req.socket.remoteAddress??'local',mobile||undefined,'send');
   if(byId&&!selected)return send(401,{error:unavailableDemoAccount});
   const challenge=sessions.issueOtp(selected?'parent:'+selected.id:mobile,otpToken);
   res.setHeader('Set-Cookie',sessionCookie(challenge,otpLifetime,'otp'));
   return send(202,selected?{expiresIn:otpLifetime,demoCode:demoOtp}:{expiresIn:otpLifetime});
 }
 if(req.method==='POST'&&url.pathname==='/api/login'){
   const input=await body(req);
   const role=input.account;
   const address=req.socket.remoteAddress??'local';
   let identity:{role:Role;name:string;parentId?:string};
   if(role==='parent'){
     if(!devParentLogin())return send(403,{error:'Parent sign-in requires a configured identity provider.'});
     if(Object.hasOwn(input,'email')){
       fields(input,['account','email','password']);
       sessions.allowLogin(address);
       const email=string(input.email,'email',160);
       const password=typeof input.password==='string'?input.password:'';
       const parent=parents.byEmailPassword(email,password);
       if(!parent)return send(401,{error:'Email or password is incorrect, or the account is inactive.'});
       identity={role,name:parent.name,parentId:parent.id};
     }else{
       const byId=Object.hasOwn(input,'parentId');
       fields(input,byId?['account','parentId','otp']:['account','mobile','otp']);
       const selected=byId?parents.demoAccount(string(input.parentId,'demo parent account',64)):undefined;
       const mobile=selected?.mobile??(typeof input.mobile==='string'?input.mobile.trim():'');
       sessions.allowLogin(address,/^\d{10}$/.test(mobile)?mobile:undefined);
       if(byId&&!selected)return send(401,{error:unavailableDemoAccount});
       if(!/^\d{10}$/.test(mobile))return send(401,{error:parentLoginError});
       if(!otpToken||!sessions.matchesOtp(otpToken,selected?'parent:'+selected.id:mobile)){
         return send(401,{error:'Request a new verification code for this parent account.'});
       }
       const registered=selected?undefined:parents.byMobile(mobile);
       const parent=selected??(registered?.active?registered:undefined);
       if(!secretMatches(input.otp,demoOtp)||!parent){
         return send(401,{error:selected?'The verification code is incorrect. Try again or request a new code.':parentLoginError});
       }
       sessions.verifiedMobile(mobile,otpToken);
       identity={role,name:parent.name,parentId:parent.id};
     }
   }else{
     fields(input,['account','password']);
     sessions.allowLogin(address);
     const account=roles.find(item=>item===role);
     if(!account||!secretMatches(input.password,staffPassword(account)))return send(401,{error:'Account or password is incorrect.'});
     identity={role:account,name:users[account].name};
   }
   const login=sessions.grant(identity,token);
   const cookie=sessionCookie(login.token,sessionTtl/1000);
   res.setHeader('Set-Cookie',role==='parent'?[cookie,sessionCookie('',0,'otp')]:cookie);
   return send(200,{role:identity.role,name:identity.name,csrf:login.session.csrf});
 }
 const session=sessions.get(token);
 const parent=session?.parentId?parents.account(session.parentId):undefined;
 if(!session||(session.role==='parent'&&(!parent?.active||!devParentLogin()))){
   if(token){sessions.revoke(token);res.setHeader('Set-Cookie',sessionCookie('',0));}
   return send(401,{error:'Sign in to SchoolPulse.'});
 }
 const role=session.role, staff=isStaff(role);
 if(req.method!=='GET'&&req.method!=='HEAD'&&!secretMatches(req.headers['x-csrf-token'],session.csrf)){
   return send(403,{error:'Your security token is missing or expired. Refresh the page and try again.'});
 }
 if(req.method==='POST'&&url.pathname==='/api/logout'){
   fields(await body(req),[]);
   sessions.revoke(token!);res.setHeader('Set-Cookie',sessionCookie('',0));return send(200,{ok:true});
 }
 if(req.method==='GET'&&url.pathname==='/api/session')return send(200,{role,name:parent?.name??session.name,csrf:session.csrf});
 if(parent){
   if(req.method==='GET'&&url.pathname==='/api/parent/children'){
     return send(200,{children:family.childSummaries(parents.children(parent.id))});
   }
   const childRoute=url.pathname.match(/^\/api\/parent\/child\/([a-f0-9-]{36})(?:\/(assistant|download|checkout))?$/);
   if(!childRoute)return send(403,{error:'This route is unavailable to parent accounts.'});
   const link=parents.child(parent.id,childRoute[1]), sub=childRoute[2];
   if(req.method==='GET'&&!sub){
     const day=url.searchParams.get('date');
     return send(200,family.dashboard(parent.id,link,day?portalDate(day):undefined));
   }
   if(req.method==='GET'&&sub==='download'){
     return sendFile(family.download(parent.id,link,url.searchParams.get('kind')??'',url.searchParams.get('id')??''));
   }
   if(req.method==='POST'&&sub==='assistant'){
     const input=await body(req);
     fields(input,['question']);
     return send(200,await answerParent(string(input.question,'question',500),()=>{
       if(!parents.account(parent.id)?.active||!sessions.get(token))throw new RequestError(401,'Sign in to SchoolPulse.');
       return family.source(parents.child(parent.id,childRoute[1]));
     },link.student,model));
   }
   if(req.method==='POST'&&sub==='checkout'){
     const input=await body(req);
     if(!parents.account(parent.id)?.active||!sessions.get(token))throw new RequestError(401,'Sign in to SchoolPulse.');
     return send(200,{checkoutUrl:await family.checkout(parents.child(parent.id,childRoute[1]),input)});
   }
   if(req.method==='POST'&&!sub){
     const input=await body(req,attachmentBodyLimit);
     if(!parents.account(parent.id)?.active||!sessions.get(token))throw new RequestError(401,'Sign in to SchoolPulse.');
     family.change(parent.id,parents.child(parent.id,childRoute[1]),input);
     return send(200,{ok:true});
   }
   return send(405,{error:'Method unavailable.'});
 }
 if(url.pathname.startsWith('/api/parent/'))return send(403,{error:'This route requires a parent account.'});
 if(role!=='parent'&&url.pathname==='/api/family'){
   if(req.method==='GET')return send(200,{...family.staffView(role),...(staff?{accounts:parents.directory()}: {})});
   if(req.method==='POST'){
     const input=await body(req,attachmentBodyLimit);
     if(staff&&input.action==='link'){
       fields(input,['action','account','student','profile','health','remove']);
       if(typeof input.profile!=='boolean'||typeof input.health!=='boolean'||typeof input.remove!=='boolean')throw new RequestError(400,'Choose valid access settings.');
       parents.setLink(string(input.account,'account',64),string(input.student,'student',64),input.profile,input.health,input.remove);
       return send(200,{ok:true});
     }
     return send(200,{ok:true,id:family.staffChange(role,input)});
   }
 }
 const staffDownload=url.pathname.match(/^\/api\/family\/attachment\/([a-f0-9-]{36})$/);
 if(staffDownload&&role!=='parent'&&req.method==='GET')return sendFile(family.staffFile(role,staffDownload[1]));
 if(req.method==='GET'&&url.pathname==='/api/workspace'){
const current=snapshot(), school=view(current.school!,role);
const teacherCases=current.cases.map(item=>({...item,events:[],goal:'',history:[],excluded:{},unavailable:undefined,
 periods:(item.periods??timetable).filter(period=>item.plan?.rows.some(row=>row.period===period.id&&row.teacher==='shah'&&row.status!=='proposed')),
 plan:item.plan?{...item.plan,rows:item.plan.rows.filter(row=>row.teacher==='shah'&&row.status!=='proposed').map(row=>({...row,alternatives:[]}))}:null})).filter(item=>item.plan?.rows.length);
 const visible=staff?current.cases:role==='teacher'?teacherCases:[];
 const date=url.searchParams.get('date')||school.date;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||Number.isNaN(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)return send(400,{error:'Choose a valid timetable date.'});
 const periods=publishedSchedule(current.school!,current.cases,role,date);
const support=staff?current.support:[]; const notifications=[...school.requests.filter(r=>r.status==='pending').map(r=>({label:'Leave request · '+r.date,status:'Awaiting approval',page:'staff'})),...visible.filter(item=>!item.closed).map(item=>({label:item.title,status:item.plan?.approved?'Monitoring acknowledgements':'Awaiting plan approval',page:'cases'})),...support.filter(item=>item.status!=='closed').map(item=>({label:'Student support · '+item.review,status:item.status==='review'?'Awaiting staff approval':'Follow-up scheduled',page:'support'}))];
 return send(200,{...school,role,user:users[role].name,mode,notifications,agentModel:model?.name??'Deterministic fallback',people:staff?people:role==='teacher'?people.filter(p=>p.id==='shah').map(({id,name})=>({id,name})):[],coveragePeriods:staff?timetable:[],timetable:periods,leave:staff?leave:[],cases:visible,support,
 actionCount:notifications.length});
 }
 if(req.method==='GET'&&url.pathname==='/api/agents'){
 if(!staff)return send(403,{error:'Agent activity is available to school operations staff.'});
 return send(200,{...runtime.dashboard(),provider:model?.status()??{state:modelError?'error':'missing-key',lastError:modelError}});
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
 const runId=write(role,state=>{
  const school=state.school!;
  record(school,role,input.action==='finance'?'FINANCE_REVIEW':'RESOURCE_REVIEW','school',input.action==='finance'?'Staff requested a read-only finance review.':'Staff requested a read-only room review.');
  return school.activity[0].id;
 });
 return send(202,{ok:true,runId});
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
 if(!staff && !(role==='teacher'&&['accept','decline'].includes(String(input.action))))return send(403,{error:'Your role cannot perform this action.'});
 let updated:Case;
 try{updated=write(role,state=>{
 const item=state.cases.find(item=>item.id===input.id);if(!item)throw Error('Coverage case unavailable.');
 if(role==='teacher'&&!item.plan?.rows.some(row=>row.period===input.period&&row.teacher==='shah'&&row.status!=='proposed'))throw Error('This assignment is unavailable to you.');
 if(input.action==='approve'){
   const edits=object(input.edits??{});
   if(Object.values(edits).some(value=>typeof value!=='string'))throw new RequestError(400,'Choose valid substitute IDs.');
   approve(item,Number(input.version),edits as Record<string,string>);
 }
 else respond(item,String(input.period),String(input.action),input.delivered!==false);
 record(state.school!,role,({approve:'TIMETABLE_CHANGED',accept:'SUBSTITUTE_ACKNOWLEDGED',decline:'COVERAGE_REPLANNED',verify:'CLASS_VERIFIED'} as Record<string,string>)[String(input.action)],item.id,item.events[0]?.detail??'Coverage updated');
 return item;
 });}catch(error){
 if(input.action==='approve'&&error instanceof Error&&error.message.startsWith('The selected teacher is no longer eligible')){
 write(role,state=>record(state.school!,role,'TIMETABLE_CONFLICT',String(input.id),'A submitted substitute edit failed deterministic eligibility validation. The official timetable was not changed.'));
 }
 throw error;
 }
 return send(200,staff?updated:{ok:true});
 }catch(error){
   if(error instanceof RequestError)return send(error.status,{error:error.message});
   if(res.headersSent){res.end();return;}
   if(req.url?.startsWith('/api/parent/')||req.url?.startsWith('/api/family')){
     console.error('Family portal request failed.',error instanceof Error?error.name:'Unknown error');
     return send(500,{error:'The family portal could not complete the request.'});
   }
   return send(409,{error:error instanceof Error?error.message:'The request could not be completed.'});
 }
}
export function closeWorkspace(){
 clearInterval(operationsTimer);
 clearInterval(hubTimer);
 clearInterval(workflowTimer);
 clearInterval(coordinationTimer);
 clearInterval(studyTimer);
 clearInterval(demoTimer);
 staffPlatform.close();
 db.close();
}
if(import.meta.main){
const server=createServer(handleRequest);
server.on('error',(err:NodeJS.ErrnoException)=>{
  if(err.code==='EADDRINUSE'){
    console.error(`Port ${port} is already in use. Another ClassWeave/SchoolPulse server may already be running at http://127.0.0.1:${port}.`);
    process.exit(1);
  }
  throw err;
});
server.listen(port,process.env.BIND_HOST??'127.0.0.1',()=>{
  const address=server.address();
  console.log('SchoolPulse AI listening at '+(typeof address==='object'&&address?'http://127.0.0.1:'+address.port:origin));
});
}
