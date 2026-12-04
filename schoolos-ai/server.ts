import {createServer, type IncomingMessage} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {people,timetable,leave,entry,propose,approve,respond,type Case,type Support} from './workflow.ts';

type Role='coordinator'|'principal'|'teacher'|'parent';
type State={cases:Case[]; support:Support[]};
const roles:Role[]=['coordinator','principal','teacher','parent'];
const mode=process.env.SCHOOLOS_MODEL_URL && process.env.SCHOOLOS_MODEL_KEY?'Configured model':'Demo planner';
await mkdir('data',{recursive:true});
const db=new DatabaseSync(process.env.SCHOOLOS_DB ?? 'data/schoolos.db');
db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS workspace(id INTEGER PRIMARY KEY, data TEXT NOT NULL)');
const load=db.prepare('SELECT data FROM workspace WHERE id=1');
const save=db.prepare('INSERT INTO workspace VALUES (1,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data');
const initial:State={cases:[],support:[]};
if(!load.get()) save.run(JSON.stringify(initial));
function write<T>(fn:(state:State)=>T){
 db.exec('BEGIN IMMEDIATE');
 try {const current:State=JSON.parse(String(load.get()!.data));const result=fn(current);
 save.run(JSON.stringify(current));db.exec('COMMIT');return result;}
 catch(error){db.exec('ROLLBACK');throw error;}
}
const demoStudents=[
 {id:'s1',name:'Ishaan Kulkarni',group:'8A',evidence:'Absent on 4 of the last 10 school days. Two mathematics assignments are overdue.'},
 {id:'s2',name:'Tara Menon',group:'7B',evidence:'Science scores dropped from 74% to 56% across the last two assessments.'}
];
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
const staticFiles:Record<string,[string,string]>={'/':['index.html','text/html'],'/app.js':['app.js','text/javascript'],'/style.css':['style.css','text/css'],'/campus.svg':['campus.svg','image/svg+xml']};
createServer(async(req,res)=>{
 const send=(status:number,data:unknown)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
 try{
 const url=new URL(req.url??'/','http://localhost');
 if(staticFiles[url.pathname] && req.method==='GET'){const [file,type]=staticFiles[url.pathname];res.writeHead(200,{'Content-Type':type});res.end(await readFile('public/'+file));return;}
 if(!url.pathname.startsWith('/api/')) return send(404,{error:'Page unavailable.'});
 const role=(req.headers['x-demo-role']??'coordinator') as Role;
 if(!roles.includes(role))return send(403,{error:'Role unavailable.'});
 const staff=role==='coordinator'||role==='principal';
 if(req.method==='GET'&&url.pathname==='/api/workspace'){
 const current:State=JSON.parse(String(load.get()!.data));
 const teacherCases=current.cases.map(item=>({...item,events:[],goal:'',history:[],excluded:{},plan:item.plan?{...item.plan,rows:item.plan.rows.filter(row=>row.teacher==='shah'&&row.status!=='proposed').map(row=>({...row,alternatives:[]}))}:null})).filter(item=>item.plan?.rows.length);
 return send(200,{mode,people:role==='parent'?[]:people,timetable:role==='parent'?[]:timetable,leave:staff?leave:[],students:staff?demoStudents:[],cases:staff?current.cases:role==='teacher'?teacherCases:[],support:staff?current.support:role==='parent'?current.support.filter(item=>item.student==='s1'&&item.status!=='review').map(({id,draft,review,status})=>({id,draft,review,status})):[]});
 }
 if(req.method!=='POST')return send(405,{error:'Method unavailable.'});
 const input=await body(req);
 if(url.pathname==='/api/create'){
 if(!staff)return send(403,{error:'Only school operations staff can open coverage cases.'});
 const goal=String(input.goal??'').trim();
 if(!goal||goal.length>500)return send(400,{error:'Enter a goal between 1 and 500 characters.'});
 if(!/cover|substitut|absen|leave|lesson|timetable/i.test(goal))return send(400,{error:'This workspace handles teacher absences and coverage. Open Student support for a referral.'});
 const names=await chooseTools(goal);
 const item=write(state=>{
 const existing=state.cases.find(item=>!item.closed);
 if(existing)return existing;
 const item:Case={id:crypto.randomUUID(),title:'Tomorrow’s class coverage',goal,date:'2026-12-07',plan:null,history:[],excluded:{},closed:false,
 events:[entry('Evidence collected',names.map(name=>name.replaceAll('_',' ')).join(' · ')),entry('Coverage case opened','Three approved leave records linked to the published timetable.')]};
 propose(item);state.cases.unshift(item);return item;
 });
 return send(201,item);
 }
 if(url.pathname==='/api/support'){
 if(!staff)return send(403,{error:'This action requires a school operations role.'});
 const result=write(state=>{
 if(input.action==='refer'){
 const pupil=demoStudents.find(person=>person.id===input.student);
 if(!pupil)throw Error('Select a student.');
 const existing=state.support.find(item=>item.student===pupil.id&&item.status!=='closed');if(existing)return existing;
 const item:Support={id:crypto.randomUUID(),student:pupil.id,evidence:pupil.evidence,owner:'Priya Sharma · Student support',
 draft:'We would like to discuss recent school progress and agree on a support plan together. Please let us know a convenient time to meet.',
 review:'2026-12-11',status:'review',outcome:''};
 state.support.unshift(item);return item;
 }
 const item=state.support.find(item=>item.id===input.id);if(!item)throw Error('Support case unavailable.');
 if(input.action==='approve'&&item.status==='review')item.status='active';
 else if(input.action==='close'&&item.status==='active'&&String(input.outcome??'').trim()){item.status='closed';item.outcome=String(input.outcome).slice(0,500);}
 else throw Error('This action does not match the support case.');
 return item;
 });return send(200,result);
 }
 if(url.pathname!=='/api/case')return send(404,{error:'Action unavailable.'});
 if(!staff && !(role==='teacher'&&['accept','decline'].includes(input.action)))return send(403,{error:'Your role cannot perform this action.'});
 const updated=write(state=>{
 const item=state.cases.find(item=>item.id===input.id);if(!item)throw Error('Coverage case unavailable.');
 if(role==='teacher'&&!item.plan?.rows.some(row=>row.period===input.period&&row.teacher==='shah'&&row.status!=='proposed'))throw Error('This assignment is unavailable to you.');
 if(input.action==='approve')approve(item,Number(input.version),input.edits??{});
 else respond(item,String(input.period),String(input.action),input.delivered!==false);
 return item;
 });
 return send(200,staff?updated:{ok:true});
 }catch(error){return send(409,{error:error instanceof Error?error.message:'The request could not be completed.'});}
}).listen(Number(process.env.PORT??4317),'127.0.0.1',()=>console.log('SchoolOS AI local demo: http://127.0.0.1:'+(process.env.PORT??4317)));


