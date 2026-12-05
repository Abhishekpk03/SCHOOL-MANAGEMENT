import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createStaffPlatform} from './staff.ts';
import {createHub} from './hub.ts';
import {GeminiError,GeminiReasoner,type Reasoner} from './agents-model.ts';
import {createOperations} from './operations.ts';

test('Phase 6 student workspace, personal intelligence, and agent workflows',{timeout:30000},async()=>{
 const folder=await mkdtemp(join(tmpdir(),'school-phase6-'));
 const config:{school:string;token:string;reasoner?:Reasoner;localStudyEvents?:boolean}={school:'',token:'isolated-phase6-agent-token-0001'};
 const pwd='fixture-password-only';
 async function launch(){
  const db=new DatabaseSync(join(folder,'test.db'));
  const staff=createStaffPlatform(db,{setupKey:'isolated-phase6-setup'}),hub=createHub(db,staff),ops=createOperations(db,staff,config);
  const server=createServer(async(req,res)=>{
   const url=new URL(req.url??'/','http://localhost');
   if(url.pathname.startsWith('/staff/api/hub/'))await hub.handle(req,res,url);
   else if(/^\/(staff\/api\/ops|student\/api|agent\/v1)\//.test(url.pathname))await ops.handle(req,res,url);
   else await staff.handle(req,res,url);
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const addr=server.address();assert.ok(addr&&typeof addr!=='string');
  return {db,hub,ops,url:'http://127.0.0.1:'+addr.port,close:async()=>{staff.close();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));db.close();}};
 }
 let app=await launch();
 function client(agent=false){
  let cookie='';
  return async(path:string,data?:unknown)=>{
   const res=await fetch(app.url+path,{headers:{cookie,...(agent?{authorization:'Bearer '+config.token}:{}),...(data?{'content-type':'application/json'}:{})},...(data?{method:'POST',body:JSON.stringify(data)}:{})});
   cookie=res.headers.get('set-cookie')?.split(';')[0]??cookie;
   return {status:res.status,value:res.headers.get('content-type')?.includes('json')?await res.json():await res.text()};
  };
 }
 const expect=async(p:Promise<{status:number;value:any}>,status=200)=>{
  const r=await p;assert.equal(r.status,status,JSON.stringify(r.value));return r.value;
 };
 const staff='/staff/api/',op=staff+'ops/',agent='/agent/v1/',st='/student/api/';
 const principal=client(),teacher1=client(),s1=client(),s2=client(),service=client(true);
 try{
  await expect(principal(staff+'setup',{key:'isolated-phase6-setup',school:'Phase6 School',name:'Principal',email:'p@phase6.test',password:pwd}),201);
  const invT=await expect(principal(staff+'invite',{email:'t1@phase6.test'}));
  await expect(teacher1(staff+'join',{invitation:new URLSearchParams(new URL(invT.link).hash.slice(1)).get('invite'),name:'Teacher One',email:'t1@phase6.test',password:pwd}),201);
  const ws0=await expect(principal(op+'workspace'));
  config.school=ws0.schoolId;
  const date=ws0.today;
  const day=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'][new Date(date+'T12:00:00Z').getUTCDay()];
  const book=[
   ['students.csv','Admission Number,Student Name,Grade,Section\nS1,Student One,8,A\nS2,Student Two,8,A'],
   ['teachers.csv','Staff ID,Teacher Name,Subject\nT1,Teacher One,Math'],
   ['timetable.csv','Teacher ID,Grade,Section,Subject,Day,Start Time,End Time,Room\nT1,8,A,Math,'+day+',09:00,10:00,R101']
  ];
  const upload:string[]=[];
  for(const [name,data] of book)upload.push((await expect(principal(staff+'hub/upload',{name,data:Buffer.from(data).toString('base64')}),201)).id);
  for(let i=0;i<book.length;i++)await app.hub.step();
  await expect(principal(staff+'hub/approve',{files:upload}));
  const tMember=app.db.prepare('SELECT id FROM staff_members WHERE school=? AND role=?').get(ws0.schoolId,'teacher')!.id as string;
  await expect(principal(op+'link',{teacher:'T1',member:tMember}));
  for(const [id,cli] of [['S1',s1],['S2',s2]] as const){
   const si=await expect(principal(op+'student-invite',{student:id}));
   await expect(cli(st+'join',{invite:new URL(si.link).hash.slice(1),password:pwd}));
  }

  // 1. Study timer persistence across restart
  await expect(s1(st+'study-timer',{action:'configure',mode:'focus',plannedMinutes:45,subject:'Math',goal:'Master quadratics'}));
  await expect(s1(st+'study-timer',{action:'start'}));
  await expect(s1(st+'study-timer',{action:'extend',extendMinutes:5}));
  await expect(s1(st+'study-timer',{action:'pause'}));
  await app.close();app=await launch();
  const s1AfterRestart=await expect(s1(st+'workspace'));
  assert.equal(s1AfterRestart.timer.status,'paused');
  assert.equal(s1AfterRestart.timer.planned_ms,50*60000);
  assert.equal(s1AfterRestart.timer.subject,'Math');
  await expect(s1(st+'study-timer',{action:'resume'}));
  await expect(s1(st+'study-timer',{action:'complete'}));
  assert.equal((await expect(s1(st+'workspace'))).focusHistory.length,1);

  // 2. Study tasks & personal reminders
  const task=await expect(s1(st+'study-task',{action:'add',title:'Practice algebra',subject:'Math',date,start:'16:00',end:'16:45'}));
  await expect(s1(st+'study-task',{action:'complete',id:task.id}));
  const rem=await expect(s1(st+'reminder',{action:'add',title:'Bring geometry box',date,time:'08:30'}));
  await expect(s1(st+'reminder',{action:'complete',id:rem.id}));
  assert.ok((await expect(s1(st+'workspace'))).reminders.some((r:any)=>r.id===rem.id&&r.completed));

  // 3. Teacher marks S1 absent -> Absence impact -> Missed-class recovery -> Teacher verifies
  const periodId=app.db.prepare('SELECT identifier FROM hub_timetable WHERE school=?').get(ws0.schoolId)!.identifier as string;
  await expect(teacher1(op+'instruction',{action:'attendance',period:periodId,date,student:'S1',status:'absent',note:'Absent'}));
  const impact=await expect(service(agent+'absence-impact?student=S1&date='+date));
  assert.equal(impact.student.identifier,'S1');
  assert.equal(impact.classesOnDate.length,1);
  await expect(s1(st+'recovery',{action:'complete',date,period:periodId,subject:'Math',notes:'Reviewed chapter 3'}));
  const recRow=(await expect(s1(st+'workspace'))).recoveryProgress[0];
  assert.ok(recRow.student_completed&&!recRow.teacher_verified);
  await expect(teacher1(op+'verify-recovery',{id:recRow.id}));
  assert.ok((await expect(s1(st+'workspace'))).recoveryProgress[0].teacher_verified);

  config.school='';
  const localPlan=await expect(s1(st+'command',{request:'Request a recovery plan'}));
  assert.match(localPlan.message,/ready to review/);
  assert.equal((await expect(s1(st+'command',{request:'Request a recovery plan'}))).id,localPlan.id);
  const proposed=(await expect(s1(st+'workspace'))).plans.find((row:any)=>row.id===localPlan.id);
  assert.equal(proposed.status,'proposed');
  assert.match(proposed.summary,/Local plan/);
  await expect(s2(st+'review-plan',{id:localPlan.id,action:'accept'}),404);
  await expect(s1(st+'review-plan',{id:localPlan.id,action:'accept'}));
  assert.ok((await expect(s1(st+'workspace'))).tasks.some((row:any)=>row.title===proposed.tasks[0]));
  let unavailable=true;
  const live=process.env.CLASSWEAVE_LIVE_FIXTURES==='1'&&process.env.GEMINI_API_KEY
   ?new GeminiReasoner(process.env.GEMINI_API_KEY,process.env.GEMINI_MODEL):undefined;
  config.reasoner={name:live?.name??'Gemini transport fixture',async generate(input){
   assert.deepEqual(Object.keys(input.context as object),['kind','steps']);
   if(unavailable)throw new GeminiError('Gemini returned HTTP 429.',true);
   return live?live.generate(input):{order:[0]};
  }};
  const queued=await expect(s1(st+'command',{request:'Request a recovery plan'}));
  await app.ops.stepStudyPlans();
  assert.equal(app.db.prepare('SELECT status FROM ops_local_study_runs WHERE plan=?').get(queued.id)?.status,'retrying');
  assert.equal((await expect(s1(st+'workspace'))).plans.find((row:any)=>row.id===queued.id).status,'requested');
  assert.equal((await expect(s2(st+'workspace'))).plans.some((row:any)=>row.id===queued.id),false);
  await app.close();app=await launch();
  unavailable=false;
  app.db.prepare('UPDATE ops_local_study_runs SET next_at=? WHERE plan=?').run(new Date(0).toISOString(),queued.id);
  await app.ops.stepStudyPlans();
  await app.ops.stepStudyPlans();
  assert.equal(app.db.prepare('SELECT status FROM ops_local_study_runs WHERE plan=?').get(queued.id)?.status,'completed');
  if(live)assert.equal(live.status().state,'ready');
  assert.equal((await expect(s1(st+'workspace'))).plans.find((row:any)=>row.id===queued.id).status,'proposed');
  await expect(s2(st+'review-plan',{id:queued.id,action:'accept'}),404);
  await expect(s1(st+'review-plan',{id:queued.id,action:'decline'}));
  config.reasoner={name:'Gemini routing fixture',async generate(input){
   assert.deepEqual(input.context,{keywords:['help','missed','class']});
   return {kind:'recovery'};
  }};
  await expect(s1(st+'command',{request:'Can you help me get caught up on a missed class?'}));
  await app.ops.stepStudentCommands();
  assert.equal(app.db.prepare("SELECT status FROM ops_student_commands WHERE request LIKE '%missed class%'").get()?.status,'completed');
  const requested=(await expect(s1(st+'workspace'))).plans.find((row:any)=>row.status==='requested');
  assert.equal(requested.kind,'recovery');
  await expect(s1(st+'review-plan',{id:requested.id,action:'accept'}),409);
  const prompt='Could you start my focus timer now?';
  await expect(s1(st+'command',{request:prompt}));
  config.reasoner={name:'Gemini routing fixture',async generate(){throw new GeminiError('Gemini returned HTTP 429.',true);}};
  await app.ops.stepStudentCommands();
  const timerCommand=app.db.prepare('SELECT id,status FROM ops_student_commands WHERE request=?').get(prompt)!;
  assert.equal(timerCommand.status,'queued');
  assert.equal(app.db.prepare('SELECT attempts FROM ops_student_command_retries WHERE command=?').get(timerCommand.id)?.attempts,1);
  app.db.prepare('UPDATE ops_student_command_retries SET next_at=? WHERE command=?').run(new Date(0).toISOString(),timerCommand.id);
  config.reasoner={name:'Gemini routing fixture',async generate(input){
   assert.deepEqual(input.context,{keywords:['start','focus','timer']});
   return {kind:'start-timer'};
  }};
  await app.ops.stepStudentCommands();
  assert.equal((await expect(s1(st+'workspace'))).timer.status,'running');
  assert.notEqual((await expect(s2(st+'workspace'))).timer.status,'running');
  config.school=ws0.schoolId;

  // 4. General academic question with attachment + teacher reply + follow-up
  const att={name:'q.txt',data:Buffer.from('Question attachment').toString('base64')};
  const q=await expect(s1(st+'question',{teacher:'T1',subject:'Math',question:'Can you explain step 2?',file:att}));
  await expect(teacher1(op+'answer-question',{id:q.id,reply:'Factor out x first.'}));
  await expect(s1(st+'question',{id:q.id,followUp:'What if the coefficient is negative?'}));
  const s1Qs=(await expect(s1(st+'workspace'))).questions;
  assert.equal(s1Qs[0].reply,'Factor out x first.');
  assert.equal(s1Qs[0].follow_up,'What if the coefficient is negative?');

  // 5. Custom appointment proposal + teacher alternative time + student accepts
  const future=new Date(Date.parse(date)+5*86400000).toISOString().slice(0,10);
  const altDate=new Date(Date.parse(date)+6*86400000).toISOString().slice(0,10);
  const prop=await expect(s1(st+'consultation',{action:'propose',teacher:'T1',subject:'Math',date:future,start:'14:00',end:'14:20',reason:'Doubt clearing'}));
  await expect(teacher1(op+'consultation',{id:prop.id,action:'propose-alternative',date:altDate,start:'15:00',end:'15:20'}));
  await expect(s1(st+'consultation',{id:prop.id,action:'accept-alternative'}));
  assert.equal((await expect(s1(st+'workspace'))).consultations.find((c:any)=>c.id===prop.id).status,'confirmed');

  // 6. External agent context, observation, execution & notifications
  const ctx=await expect(service(agent+'student-context?student=S1&date='+date));
  assert.equal(ctx.student.identifier,'S1');
  const obs=await expect(service(agent+'student-observation',{student:'S1',subject:'Math',observedChange:'Recent absence coincided with missed algebra topic.',evidence:[{type:'attendance',date}],suggestedActions:['Review chapter 3 notes']}));
  await expect(s1(st+'observation',{id:obs.id,action:'acknowledge'}));
  assert.equal((await expect(s1(st+'workspace'))).observations[0].status,'acknowledged');
  const exec=await expect(service(agent+'student-execution',{id:'exec-1',student:'S1',operation:'add-study-tasks',tasks:[{title:'Revise quadratic formula',subject:'Math',durationMinutes:30}]}));
  assert.equal(exec.status,'completed');
  assert.equal((await expect(service(agent+'student-execution?id=exec-1'))).status,'completed');

  // 7. Student upload privacy & private fee receipt
  const doc=await expect(s1(st+'upload',{file:{name:'notes.txt',data:Buffer.from('My private notes').toString('base64')}}));
  await expect(s2(st+'file?id='+doc.id),404);
  app.db.prepare("INSERT INTO hub_fees(school,identifier,student,amount,currency,date,status,source,updated) VALUES (?,?,?,?,?,?,?,?,?)").run(ws0.schoolId,'FEE-1','S1',1200,'INR',date,'paid',upload[0],new Date().toISOString());
  const receipt=await expect(s1(st+'receipt?id=FEE-1'));
  assert.match(receipt,/OFFICIAL FEE RECEIPT/);
  await expect(s2(st+'receipt?id=FEE-1'),404);

  // 8. Notification preferences preserve urgent kinds
  const prefs=await expect(s1(st+'notification-preferences',{mutedKinds:['learning-material','schedule-update']}));
  assert.deepEqual(prefs.mutedKinds,['learning-material']);

  // 9. Unified request center & cancellation
  const req1=await expect(s1(st+'request',{kind:'academic support',reference:date,message:'Need extra worksheet'}));
  await expect(s1(st+'request',{action:'cancel',id:req1.id}));
  assert.equal((await expect(s1(st+'workspace'))).requests.find((r:any)=>r.id===req1.id).status,'cancelled');
  config.school='';
  config.localStudyEvents=true;
  app.ops.stepWorkflows();
  app.ops.stepWorkflows();
  const absencePlans=app.db.prepare(`SELECT p.student,p.kind FROM ops_plan_triggers t
    JOIN ops_events e ON e.id=t.event JOIN ops_student_plans p ON p.id=t.plan WHERE e.type='STUDENT_ABSENT'`).all();
  assert.deepEqual(absencePlans.map(row=>[row.student,row.kind]),[['S1','recovery']]);
 }finally{
  await app.close();await rm(folder,{recursive:true,force:true});
 }
});
