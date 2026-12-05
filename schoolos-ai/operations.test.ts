
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createStaffPlatform} from './staff.ts';
import {createHub} from './hub.ts';
import {createOperations} from './operations.ts';
import {GeminiReasoner,type Reasoner} from './agents-model.ts';
import {createCoordination} from './coordination.ts';
import {createCoordinationAgent} from './coordination-agent.ts';

test('Phase 3 HTTP workflow scopes students, serializes simultaneous acceptance, and persists an override',{timeout:60000},async()=>{
 const folder=await mkdtemp(join(tmpdir(),'school-operations-'));
 const config:{school:string;token:string;reasoner?:Reasoner}={school:'',token:'isolated-fixture-agent-token-only'};
 const pwd='fixture-password-only';
 async function launch(){
  const db=new DatabaseSync(join(folder,'test.db'));
  const staff=createStaffPlatform(db,{setupKey:'isolated-operations-fixture'}),hub=createHub(db,staff),ops=createOperations(db,staff,config);
  const server=createServer(async(req,res)=>{
   const url=new URL(req.url??'/','http://localhost');
   const assets:Record<string,string>={'/review-dialog.js':'review-dialog.js','/review-dialog.css':'review-dialog.css','/student/':'student.html','/student/ui.js':'student.js','/staff/ui.css':'staff.css','/staff/hub.css':'hub.css','/staff/operations.css':'operations.css'};
   if(assets[url.pathname]){
    const file=assets[url.pathname];res.setHeader('Content-Type',file.endsWith('.css')?'text/css':file.endsWith('.js')?'text/javascript':'text/html');
    res.end(await readFile(new URL('./public/'+file,import.meta.url)));return;
   }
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
 const staff='/staff/api/',op=staff+'ops/',agent='/agent/v1/',st='/student/api/';
 const master=client(),absent=client(),one=client(),two=client(),unrelated=client(),s1=client(),s2=client(),service=client(true);
 const expect=async(promise:Promise<{status:number;value:any}>,status=200)=>{
  const response=await promise;assert.equal(response.status,status,JSON.stringify(response.value));return response.value;
 };
 try{
  await expect(master(staff+'setup',{key:'isolated-operations-fixture',school:'Fixture School',name:'Fixture Principal',email:'principal@fixture.test',password:pwd}),201);
  for(const [index,client] of [absent,one,two,unrelated].entries()){
   const email='teacher'+index+'@fixture.test', invite=await expect(master(staff+'invite',{email}));
   const token=new URLSearchParams(new URL(invite.link).hash.slice(1)).get('invite');
   await expect(client(staff+'join',{invitation:token,name:'Teacher '+index,email,password:pwd}),201);
  }
  const original=await expect(master(op+'workspace'));
  assert.equal(original.agent.connected,false);
  config.school=original.schoolId;
  const date=original.today;
  const day=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'][new Date(date+'T12:00:00Z').getUTCDay()];
  const book=[
   ['students.csv','Admission Number,Student Name,Grade,Section\n0001,Fixture Student One,8,A\n0002,Fixture Student Two,9,A'],
   ['teachers.csv','Staff ID,Teacher Name,Subject\nA,Fixture Absent,Math\nB,Fixture One,Math\nC,Fixture Two,Math\nD,Fixture Other,Math'],
   ['timetable.csv','Teacher ID,Grade,Section,Subject,Day,Start Time,End Time,Room\nA,8,A,Math,'+day+',09:00,10:00,R1\nD,9,A,Math,'+day+',09:00,10:00,R2\nA,8,A,Math,'+day+',10:00,11:00,R1\nA,8,A,Math,'+day+',11:00,12:00,R1']
  ];
  const upload=[];
  for(const [name,data] of book){upload.push((await expect(master(staff+'hub/upload',{name,data:Buffer.from(data).toString('base64')}),201)).id);}
  for(let i=0;i<book.length;i++)await app.hub.step();
  const imported=await expect(master(staff+'hub/approve',{files:upload}));
  assert.equal(imported.created,10,JSON.stringify(imported.rows));
  for(const [index,client] of [absent,one,two,unrelated].entries()){
   const member=(await expect(client(staff+'workspace'))).actor.id;
   await expect(master(op+'link',{teacher:'ABCD'[index],member}));
  }
  const own=await expect(absent(op+'workspace'));
  assert.deepEqual(own.students.map((p:any)=>p.identifier),['0001']);
  const period=own.timetable[0].identifier;
  for(const [client,student] of [[s1,'0001'],[s2,'0002']] as const){
   const invitation=await expect(master(op+'student-invite',{student}));
   await expect(client(st+'join',{invite:new URL(invitation.link).hash.slice(1),password:pwd}));
   await expect(client(staff+'workspace'),401);await expect(client(op+'workspace'),401);
  }
  const assignment=await expect(absent(op+'assignment',{action:'publish',period,title:'Fixture homework',instructions:'Solve question 1',due:new Date(Date.now()+86400000).toISOString(),maximum:10}));
  await expect(s1(st+'command',{request:'Add task: Review fractions'}));
  assert.equal((await expect(s1(st+'workspace'))).tasks[0].title,'Review fractions');
  assert.equal((await expect(s2(st+'workspace'))).tasks.length,0);
  for(const request of ['Start study timer','Pause study timer','Resume study timer','Finish study timer','Reset study timer','Complete task: Review fractions']){
   await expect(s1(st+'command',{request}));
  }
  await expect(s2(st+'command',{request:'Ask about Fixture homework: What chapter?'}),400);
  await expect(s2(st+'command',{request:'Submit assignment Fixture homework: My answer'}),400);
  await expect(s1(st+'command',{request:'Accept assignment Fixture homework'}));
  await expect(s1(st+'command',{request:'Submit assignment Fixture homework: My answer'}));
  await expect(s1(st+'draft',{id:assignment.id,body:'Private work in progress'}));
  assert.equal((await expect(s1(st+'workspace'))).assignments[0].draft,'Private work in progress');
  await expect(s1(st+'submit',{id:assignment.id,file:{name:'answer.txt',data:Buffer.from('written answer').toString('base64')}}));
  const uploaded=(await expect(s1(st+'workspace'))).assignments[0].history[0].file;
  assert.equal(await expect(absent(op+'file?id='+uploaded)),'written answer');
  await expect(s2(st+'file?id='+uploaded),404);
  await expect(unrelated(op+'file?id='+uploaded),404);
  await expect(s1(st+'command',{request:'Request a revision plan'}));
  const requested=(await expect(s1(st+'workspace'))).plans[0];
  const context=await expect(service(agent+'student-plan?id='+requested.id));
  assert.equal(context.evidence[0].id,assignment.id);
  await expect(service(agent+'student-plan',{id:requested.id,summary:'Review the assigned work.',tasks:['Review exercise one']}));
  await expect(s2(st+'review-plan',{id:requested.id,action:'accept'}),404);
  for(let i=0;i<2;i++)await expect(s1(st+'review-plan',{id:requested.id,action:'accept'}));
  assert.equal((await expect(s1(st+'workspace'))).tasks.filter((t:any)=>t.title==='Review exercise one').length,1);
  await expect(s1(st+'command',{request:'Please organize my homework and start my focus session.'}));
  const eventStream=await expect(service(agent+'events'));
  const command=eventStream.events.find((e:any)=>e.type==='STUDENT_COMMAND_REQUESTED').entity;
  const actions=[{tool:'add-task',title:'Work on homework'},{tool:'start-timer'}];
  await expect(service(agent+'student-command',{id:command,actions:[actions[0],{tool:'change-mark'}]}),403);
  assert.ok(!(await expect(s1(st+'workspace'))).tasks.some((t:any)=>t.title==='Work on homework'));
  for(let i=0;i<2;i++)await expect(service(agent+'student-command',{id:command,actions}));
  assert.equal((await expect(s1(st+'workspace'))).tasks.filter((t:any)=>t.title==='Work on homework').length,1);
  assert.equal((await expect(s1(st+'workspace'))).timer.status,'running');
  await expect(s1(st+'command',{request:'Report absence '+date+': I will miss class.'}));
  const report=(await expect(master(op+'workspace'))).studentRequests[0];
  assert.equal((await expect(s2(st+'workspace'))).requests.length,0);
  await expect(absent(op+'resolve-student-request',{id:report.id,reply:'Reviewed'}),403);
  await expect(master(op+'resolve-student-request',{id:report.id,reply:'Reviewed'}));
  assert.equal((await expect(s1(st+'workspace'))).requests[0].reply,'Reviewed');
  await expect(s1(st+'command',{request:'Ask about Fixture homework: What chapter?'}));
  const question=(await expect(absent(op+'workspace'))).academicQuestions[0];
  await expect(unrelated(op+'answer-question',{id:question.id,reply:'Unauthorized'}),404);
  await expect(absent(op+'answer-question',{id:question.id,reply:'Chapter two.'}));
  assert.equal((await expect(s1(st+'workspace'))).questions[0].reply,'Chapter two.');
  app.db.prepare("UPDATE hub_teachers SET department=CASE WHEN identifier='D' THEN 'Science' ELSE 'Math' END WHERE school=?").run(config.school);
  await expect(one(op+'staff-task',{action:'lead',teacher:'B',enabled:true}),403);
  await expect(master(op+'staff-task',{action:'lead',teacher:'B',enabled:true}));
  await expect(one(op+'staff-task',{action:'assign',teacher:'D',title:'Restricted',details:'Out of department'}),403);
  const delegated=await expect(one(op+'staff-task',{action:'assign',teacher:'A',title:'Prepare review',details:'Prepare a short review'}));
  assert.equal((await expect(unrelated(op+'workspace'))).staffTasks.length,0);
  await expect(absent(op+'staff-task',{action:'seen',id:delegated.id}));
  assert.ok((await expect(one(op+'workspace'))).staffTasks[0].seen);
  await expect(absent(op+'staff-task',{action:'accept',id:delegated.id}));
  assert.ok((await expect(one(op+'workspace'))).staffTasks[0].accepted);
  assert.ok((await expect(master(op+'workspace'))).staffTasks.some((item:any)=>item.id===delegated.id&&item.accepted));
  await expect(master(op+'staff-task',{action:'lead',teacher:'B',enabled:false}));
  await expect(one(op+'staff-task',{action:'assign',teacher:'A',title:'Revoked',details:'Permission has ended'}),403);
  const targetInput={action:'publish',period,title:'Individual worksheet',instructions:'Complete question 2',due:new Date(Date.now()+86400000).toISOString(),maximum:10};
  await expect(absent(op+'assignment',{...targetInput,students:['0002']}),403);
  const targeted=await expect(absent(op+'assignment',{...targetInput,students:['0001']}));
  await expect(s2(st+'accept-assignment',{id:targeted.id}),404);
  await expect(s1(st+'accept-assignment',{id:targeted.id}));
  const targetedRecord=(await expect(absent(op+'workspace'))).assignments.find((row:any)=>row.id===targeted.id);
  assert.ok(targetedRecord.recipients[0].accepted);
  const privateTask=await expect(absent(op+'personal-item',{action:'save',kind:'task',title:'Private grading plan',details:'Private contents',due:date,minutes:30}));
  await expect(one(op+'personal-item',{action:'status',id:privateTask.id,status:'complete'}),404);
  await expect(master(op+'personal-item',{action:'status',id:privateTask.id,status:'complete'}),403);
  assert.equal((await expect(master(op+'workspace'))).personal.length,0);
  assert.equal((await expect(one(op+'workspace'))).personal.length,0);
  const teacherWorkspace=await expect(absent(op+'workspace'));
  assert.equal(teacherWorkspace.personal[0].details,'Private contents');
  assert.equal(teacherWorkspace.coordination[0].teachers[0].identifier,'A');
  assert.ok(teacherWorkspace.coordination[0].commitments.some((row:any)=>row.id===assignment.id));
  assert.equal((await expect(unrelated(op+'workspace'))).coordination[0].commitments.length,0);
  await expect(absent(op+'personal-item',{action:'status',id:privateTask.id,status:'complete'}));
  assert.equal((await expect(absent(op+'workspace'))).personal[0].status,'complete');
  const publication=(await expect(service(agent+'events'))).events.find((event:any)=>event.type==='ASSIGNMENT_PUBLISHED'&&event.entity===assignment.id);
  const evidence=await expect(service(agent+'academic-commitment?event='+publication.id));
  assert.equal(evidence.assignment.id,assignment.id);
  assert.equal(evidence.recipientCount,1);
  assert.equal(evidence.assignment.instructions,undefined);
  await expect(service(agent+'academic-commitment?event='+privateTask.id),404);
  assert.equal((await expect(absent(op+'teacher-assist',{request:'Add a note: Bring graph paper'}))).mode,'Basic commands');
  assert.equal((await expect(absent(op+'teacher-assist',{request:'Show my schedule for '+date}))).date,date);
  assert.equal((await expect(absent(op+'teacher-assist',{request:'Show my students'}))).page,'students');
  await expect(unrelated(op+'student-message',{recipient:'0001',message:'Out of scope'}),400);
  const messagePlan=(await expect(absent(op+'teacher-assist',{request:'Message 0001: Bring your textbook.'}))).plan;
  assert.equal((await expect(s1(st+'workspace'))).notices.some((row:any)=>row.kind==='teacher-message'),false);
  await expect(one(op+'teacher-assist-confirm',{id:messagePlan.id}),404);
  const delivery=await expect(absent(op+'teacher-assist-confirm',{id:messagePlan.id}));
  assert.deepEqual(await expect(absent(op+'teacher-assist-confirm',{id:messagePlan.id})),delivery);
  assert.equal((await expect(s1(st+'workspace'))).notices.filter((row:any)=>row.kind==='teacher-message').length,1);
  assert.equal((await expect(s2(st+'workspace'))).notices.some((row:any)=>row.kind==='teacher-message'),false);
  await expect(master(op+'teacher-assist',{request:'Add a note: Bring graph paper'}),403);
  config.reasoner={name:'Fixture reasoner',async generate(){
   return {kind:'assignment',title:'Assistant worksheet',details:'Complete exercise 2',due:new Date(Date.now()+2*86400000).toISOString(),maximum:'10',period};
  }};
  const proposal=await expect(absent(op+'teacher-assist',{request:'Prepare my maths worksheet for publication.'}));
  assert.ok(proposal.plan.id);
  assert.ok(!(await expect(s1(st+'workspace'))).assignments.some((row:any)=>row.title==='Assistant worksheet'));
  await expect(one(op+'teacher-assist-confirm',{id:proposal.plan.id}),404);
  const published=await expect(absent(op+'teacher-assist-confirm',{id:proposal.plan.id}));
  assert.deepEqual(await expect(absent(op+'teacher-assist-confirm',{id:proposal.plan.id})),published);
  config.reasoner=undefined;
  assert.ok((await expect(s1(st+'workspace'))).assignments.some((row:any)=>row.id===assignment.id));
  assert.equal((await expect(s2(st+'workspace'))).assignments.length,0);
  await expect(s1(st+'submit',{id:assignment.id,body:'Fixture completion'}));
  await expect(absent(op+'assignment',{action:'grade',id:assignment.id,student:'0001',score:9,feedback:'Good'}));
  assert.equal((await expect(s1(st+'workspace'))).assignments.find((row:any)=>row.id===assignment.id).score,9);
  await expect(absent(op+'instruction',{action:'attendance',period,date,student:'0002',status:'present'}),403);
  await expect(absent(op+'instruction',{action:'attendance',period,date,student:'0001',status:'present'}));
  const support={student:'0001'};
  const supportApi=op+'student-support';
  await expect(unrelated(supportApi,{...support,action:'prepare'}),404);
  const obsolete=await expect(absent(supportApi,{...support,action:'prepare'}));
  await expect(absent(op+'assignment',{action:'grade',id:assignment.id,student:'0001',score:8,feedback:'Review calculation'}));
  const approve={...support,action:'approve',details:'Review the worksheet with the student',reviewDate:date};
  await expect(absent(supportApi,{...approve,id:obsolete.id}),409);
  const prepared=await expect(absent(supportApi,{...support,action:'prepare'}));
  const review=await expect(absent(supportApi,{...approve,id:prepared.id}));
  assert.deepEqual(await expect(absent(supportApi,{...approve,id:prepared.id})),review);
  assert.equal((await expect(master(op+'workspace'))).supportPlans.length,0);
  const teacherAfterApproval=await expect(absent(op+'workspace'));
  assert.ok(teacherAfterApproval.personal.some((row:any)=>row.title==='Follow up with Fixture Student One'));
  await expect(absent(supportApi,{...support,action:'reverse',id:prepared.id}));
  assert.equal((await expect(absent(op+'workspace'))).supportPlans.find((row:any)=>row.id===prepared.id).status,'reversed');
  const followUp=await expect(absent(supportApi,{...support,action:'prepare'}));
  await expect(absent(supportApi,{...approve,id:followUp.id}));
  app.ops.stepWorkflows();
  const afterSchedule=await expect(absent(op+'workspace'));
  assert.equal(afterSchedule.supportPlans.find((row:any)=>row.id===followUp.id).status,'review-due');
  const activeTask=afterSchedule.personal.find((row:any)=>row.title==='Follow up with Fixture Student One'&&row.status==='open');
  await expect(absent(op+'personal-item',{id:activeTask.id,action:'status',status:'complete'}));
  await expect(absent(supportApi,{...support,action:'reverse',id:followUp.id}),409);
  const catchUp={period,from:date,to:date,minimum:1,title:'Catch-up work',details:'Review exercise 3',due:new Date(Date.now()+86400000).toISOString(),maximum:10,followUp:date};
  assert.equal((await expect(absent(op+'teacher-catch-up',catchUp))).plan,undefined);
  await expect(unrelated(op+'teacher-catch-up',catchUp),403);
  await expect(absent(op+'instruction',{action:'attendance',period,date,student:'0001',status:'absent',note:'Verified absence'}));
  const staleCatchUp=(await expect(absent(op+'teacher-catch-up',catchUp))).plan;
  assert.deepEqual(staleCatchUp.recipients.map((row:any)=>row.id),['0001']);
  await expect(absent(op+'instruction',{action:'attendance',period,date,student:'0001',status:'excused',note:'Leave verified'}));
  await expect(absent(op+'teacher-assist-confirm',{id:staleCatchUp.id}),409);
  await expect(absent(op+'instruction',{action:'attendance',period,date,student:'0001',status:'absent',note:'Excuse did not apply'}));
  const freshCatchUp=(await expect(absent(op+'teacher-catch-up',catchUp))).plan;
  const completed=await expect(absent(op+'teacher-assist-confirm',{id:freshCatchUp.id}));
  assert.ok(completed.followUp);
  assert.deepEqual(await expect(absent(op+'teacher-assist-confirm',{id:freshCatchUp.id})),completed);
  assert.ok((await expect(s1(st+'workspace'))).assignments.some((row:any)=>row.id===completed.id));
  assert.ok(!(await expect(s2(st+'workspace'))).assignments.some((row:any)=>row.id===completed.id));
  const leave=await expect(absent(op+'leave',{action:'submit',note:'Review fixture letter',attachment:{name:'letter.txt',data:Buffer.from('Fixture leave contents').toString('base64')}}));
  const entered=(await expect(master(op+'workspace'))).requests.find((l:any)=>l.id===leave.id);
  await expect(unrelated(op+'file?id='+entered.file),404);
  assert.match(await expect(master(op+'file?id='+entered.file)),/Fixture leave contents/);
  await expect(client()(agent+'events'),401);
  assert.ok((await expect(service(agent+'events'))).events.some((e:any)=>e.type==='LEAVE_LETTER_SUBMITTED'));
  await expect(service(agent+'leave-extraction',{id:leave.id,start:date,end:date,summary:'Extracted fixture dates'}));
  await expect(master(op+'leave',{id:leave.id,action:'approve',start:date,end:date}));
  const events=(await expect(service(agent+'events'))).events;
  const trigger=events.find((e:any)=>e.type==='SUBSTITUTION_REQUIRED');
  assert.ok(trigger);
  const deadline=new Date(Date.now()+60000).toISOString();
  const payload={id:'phase-three-fixture',workflow:leave.id,event:trigger.id,leave:leave.id,period,date,deadline,strategy:'simultaneous',candidates:[{teacher:'B',rank:1},{teacher:'C',rank:2}]};
  await expect(service(agent+'proposals',{...payload,recipients:['wrong']}),400);
  await expect(service(agent+'proposals',{...payload,candidates:[{teacher:'D',rank:1}]}),409);
  await expect(service(agent+'proposals',payload));
  assert.equal((await expect(service(agent+'proposals',payload))).replayed,true);
  assert.equal((await expect(one(op+'workspace'))).offers.length,0);
  await expect(master(op+'proposal-action',{id:payload.id,action:'approve'}));
  const offer1=(await expect(one(op+'workspace'))).offers[0],offer2=(await expect(two(op+'workspace'))).offers[0];
  assert.equal((await expect(unrelated(op+'workspace'))).offers.length,0);
  const outcomes=await Promise.all([one(op+'offer',{id:offer1.id,action:'accept'}),two(op+'offer',{id:offer2.id,action:'accept'})]);
  assert.deepEqual(outcomes.map(x=>x.status).sort(),[200,409]);
  await expect(service(agent+'request-finalization',{id:payload.id}));
  assert.equal((await expect(service(agent+'outcome?id='+payload.id))).proposal.status,'reserved');
  await expect(master(op+'proposal-action',{id:payload.id,action:'finalize'}));
  assert.equal(app.db.prepare('SELECT teacher FROM hub_timetable WHERE school=? AND identifier=?').get(config.school,period)!.teacher,'A');
  assert.equal((await expect(s1(st+'workspace'))).notices.filter((n:any)=>n.kind==='schedule-update').length,1);
  assert.equal((await expect(s2(st+'workspace'))).notices.filter((n:any)=>n.kind==='schedule-update').length,0);
  assert.equal((await expect(service(agent+'outcome?id='+payload.id))).proposal.status,'finalized');
  assert.equal((await expect(service(agent+'proposals',payload))).replayed,true);
  const second={...payload,id:'decline-fixture',period:own.timetable[1].identifier,strategy:'sequential'};
  await expect(service(agent+'proposals',second));await expect(master(op+'proposal-action',{id:second.id,action:'approve'}));
  assert.equal((await expect(two(op+'workspace'))).offers.some((o:any)=>o.proposal===second.id),false);
  const activeB=(await expect(one(op+'workspace'))).offers.find((o:any)=>o.proposal===second.id);
  await expect(one(op+'offer',{id:activeB.id,action:'decline',reason:'Fixture conflict'}));
  const activeC=(await expect(two(op+'workspace'))).offers.find((o:any)=>o.proposal===second.id);
  assert.equal(activeC.status,'active');
  const third={...payload,id:'expiry-fixture',period:own.timetable[2].identifier,strategy:'single',candidates:[{teacher:'B',rank:1}]};
  await expect(service(agent+'proposals',third));await expect(master(op+'proposal-action',{id:third.id,action:'approve'}));
  app.db.prepare('UPDATE ops_proposals SET deadline=? WHERE id=?').run(new Date(Date.now()-1000).toISOString(),third.id);app.ops.tick();
  const latest=[];
  let cursor=0;
  for(;;){
   const batch=await expect(service(agent+'events?after='+cursor));
   latest.push(...batch.events);
   if(batch.events.length<100)break;
   cursor=batch.cursor;
  }
  assert.ok(latest.some((e:any)=>e.type==='SUBSTITUTION_DECLINED'));
  assert.ok(latest.some((e:any)=>e.type==='SUBSTITUTION_EXPIRED'));
  assert.ok(latest.some((e:any)=>e.type==='REPLANNING_REQUIRED'&&e.entity===third.id));
  await expect(absent(op+'run-workflow',{kind:'attendance'}),403);
  await expect(absent(op+'instruction',{action:'attendance',period:own.timetable[1].identifier,date,student:'0001',status:'absent'}));
  await expect(absent(op+'instruction',{action:'attendance',period:own.timetable[2].identifier,date,student:'0001',status:'absent'}));
  const manual=await expect(master(op+'run-workflow',{kind:'attendance'}));
  await app.close();app=await launch();
  const externalSchool=config.school;
  let coverageCalls=0;
  config.school='';
  const live=process.env.CLASSWEAVE_LIVE_FIXTURES==='1'&&process.env.GEMINI_API_KEY
   ?new GeminiReasoner(process.env.GEMINI_API_KEY,process.env.GEMINI_MODEL):undefined;
  config.reasoner={name:live?.name??'Gemini coverage transport fixture',async generate(input){
   coverageCalls++;
   const slots=input.context as {slot:number;loads:number[]}[];
   assert.ok(slots.every(slot=>slot.loads.every(Number.isInteger)));
   return live?live.generate(input):{slots:slots.map(slot=>({slot:slot.slot,order:slot.loads.map((_,index)=>index)}))};
  }};
  app.ops.stepWorkflows();
  await app.ops.stepCoverage();
  await app.ops.stepCoverage();
  assert.equal(coverageCalls,1);
  if(live){
   assert.equal(live.status().state,'ready');
   assert.ok(app.db.prepare("SELECT 1 FROM ops_workflow_steps WHERE summary LIKE 'Gemini%ranked eligible substitutes%'").get());
  }
  config.school=externalSchool;
  delete config.reasoner;
  app.ops.stepWorkflows();
  const diagnostics=await expect(master(op+'diagnostics'));
  assert.ok(diagnostics.workflows.some((row:any)=>row.kind==='coverage'&&row.status==='awaiting-approval'));
  await expect(absent(op+'diagnostics'),403);
  const activities=(await expect(master(op+'workspace'))).workflows;
  assert.ok(activities.some((row:any)=>row.id===manual.id&&row.status==='completed'));
  assert.equal(activities.filter((row:any)=>row.kind==='coverage'&&row.source==='event').length,1);
  assert.equal(activities.filter((row:any)=>row.kind==='attendance'&&row.source==='scheduled').length,1);
  const pending=(await expect(master(op+'workspace'))).proposals.find((row:any)=>row.origin==='school-workflow');
  assert.equal(pending.status,'pending');
  assert.equal((await expect(two(op+'workspace'))).offers.some((row:any)=>row.proposal===pending.id),false);
  const reviews=(await expect(absent(op+'workspace'))).attendanceReviews;
  assert.equal(reviews.length,1);
  assert.equal((await expect(unrelated(op+'workspace'))).attendanceReviews.length,0);
  await expect(absent(op+'instruction',{action:'attendance',period:own.timetable[2].identifier,date,student:'0001',status:'excused',note:'Approved excuse'}));app.ops.stepWorkflows();
  assert.equal((await expect(absent(op+'workspace'))).attendanceReviews.length,0);
  assert.equal((await expect(service(agent+'outcome?id='+payload.id))).reservation.status,'confirmed');
  assert.match(await expect(service(agent+'leave-letter?id='+leave.id)),/Fixture leave contents/);
  assert.equal((await expect(s1(st+'workspace'))).assignments[0].id,assignment.id);
  assert.equal(await expect(absent(op+'file?id='+uploaded)),'written answer');
  const future=new Date(Date.parse(date)+14*86400000).toISOString().slice(0,10);
  const slot=await expect(absent(op+'consultation',{action:'publish',date:future,start:'14:00',end:'14:20'}));
  await expect(s2(st+'consultation',{action:'request',id:slot.id,reason:'Discussion'}),404);
  await expect(s1(st+'consultation',{action:'request',id:slot.id,reason:'Discuss my feedback'}));
  await expect(absent(op+'consultation',{action:'confirm',id:slot.id}));
  assert.equal((await expect(s1(st+'workspace'))).consultations[0].status,'confirmed');
  const examination={period,kind:'Examination',title:'Math test',date:future,start:'14:00',end:'14:40',details:'Fractions'};
  await expect(absent(op+'academic-calendar',examination),409);
  const exam=await expect(absent(op+'academic-calendar',{...examination,start:'15:00',end:'15:40'}));
  await expect(absent(op+'academic-calendar',{id:exam.id,date:future,start:'16:00',end:'16:40'}));
  assert.equal((await expect(s1(st+'workspace'))).academicCalendar[0].start,'16:00');
  assert.equal((await expect(s2(st+'workspace'))).academicCalendar.length,0);
  app.db.prepare("UPDATE hub_students SET class='8' WHERE school=? AND identifier='0002'").run(config.school);
  const activity=await expect(absent(op+'assignment',{action:'publish',period,title:'Joint project',instructions:'Prepare shared material',due:new Date(Date.now()+86400000).toISOString(),maximum:10}));
  const group=await expect(absent(op+'group-task',{action:'create',assignment:activity.id,title:'Gather shared materials',members:'0001,0002',owner:'0001'}));
  const offer=await expect(s1(st+'group-task',{action:'offer',task:group.id,recipient:'0002',reason:'Please collect the group materials'}));
  const handover={task:group.id,id:offer.id};
  const answers=await Promise.all([s2(st+'group-task',{...handover,action:'accept'}),s2(st+'group-task',{...handover,action:'accept'})]);
  assert.deepEqual(answers.map(r=>r.status).sort(),[200,409]);
  assert.equal((await expect(s1(st+'workspace'))).groupTasks[0].owner,'0001');
  await expect(absent(op+'group-task',{...handover,action:'approve'}));
  assert.equal((await expect(s2(st+'workspace'))).groupTasks[0].owner,'0002');
  const material={name:'group.txt',data:Buffer.from('Group notes').toString('base64')};
  await expect(s1(st+'group-task',{action:'share',task:group.id,recipient:'unknown',file:material}),403);
  await expect(s1(st+'group-task',{action:'share',task:group.id,recipient:'0002',file:material}));
  const shared=(await expect(s2(st+'workspace'))).groupTasks[0].files[0].file;
  assert.equal(await expect(s2(st+'file?id='+shared)),'Group notes');
  await expect(unrelated(op+'file?id='+shared),404);
  const extension=await expect(s1(st+'extension',{id:activity.id,proposed:new Date(Date.now()+86400000*4).toISOString(),reason:'Additional time'}));
  await expect(absent(op+'review-extension',{id:extension.id,action:'approve'}));
  assert.notEqual((await expect(s1(st+'workspace'))).assignments.find((a:any)=>a.id===activity.id).due,(await expect(s2(st+'workspace'))).assignments.find((a:any)=>a.id===activity.id).due);
  await expect(absent(op+'publish-resource',{period,kind:'Syllabus',title:'Term scope',description:'Fractions',attachment:material}));
  const resource=(await expect(s1(st+'workspace'))).resources[0];
  assert.equal(await expect(s1(st+'file?id='+resource.file)),'Group notes');
  app.db.prepare("INSERT INTO hub_fees(school,identifier,student,amount,currency,date,status,source,updated) VALUES (?,?,?,?,?,?,?,?,?)").run(config.school,'fee-test','0001',75,'INR',date,'due',upload[0],new Date().toISOString());
  assert.equal((await expect(s1(st+'workspace'))).fees[0].amount,75);
  assert.ok(!(await expect(s2(st+'workspace'))).notices.some((n:any)=>n.kind==='fee-update'));
  await expect(s2(st+'command',{request:'Query fee fee-test: What is this for?'}),404);
  await expect(s1(st+'command',{request:'Query fee fee-test: What is this for?'}));
  const coordination=createCoordination(app.db,{session:()=>undefined});
  for(let batch=0;batch<4;batch++)coordination.stepReviews();
  const nativeEvents=['ATTENDANCE_RECORDED','ASSIGNMENT_GRADED','TIMETABLE_UPDATED'];
  const active=new Set(app.db.prepare("SELECT DISTINCT type FROM coord_local_reviews WHERE status='checked'").all().map(row=>row.type));
  for(const type of nativeEvents)assert.ok(active.has(type),type);
  const calls:string[]=[];
  const liveSpecialists=process.env.CLASSWEAVE_LIVE_NATIVE==='1'
   ?new GeminiReasoner(process.env.GEMINI_API_KEY??'',process.env.GEMINI_MODEL):undefined;
  const liveCompleted=new Set<string>();
  const specialistWorker=createCoordinationAgent(app.db,{name:'Fixture coordination provider',async generate(input){
   assert.doesNotMatch(JSON.stringify(input.context),/Fixture Student|0001|0002/);
   calls.push(input.instructions);
   const specialist=['Attendance','Academic Performance','Timetable'].find(name=>input.instructions.startsWith('You are the '+name+' specialist.'));
   if(liveSpecialists&&specialist&&!liveCompleted.has(specialist)){
    const reply=await liveSpecialists.generate(input);
    liveCompleted.add(specialist);
    return reply;
   }
   return {action:input.schema.properties!.action.enum![0]};
  }});
  for(let batch=0;batch<30;batch++)await specialistWorker.step();
  const completedReviews=app.db.prepare("SELECT DISTINCT r.type FROM coord_agent_reviews a JOIN coord_local_reviews r ON r.event=a.event WHERE a.status='completed'").all();
  for(const type of nativeEvents)assert.ok(completedReviews.some(row=>row.type===type),type);
  assert.ok(calls.length>=nativeEvents.length);
  if(liveSpecialists)assert.equal(liveCompleted.size,3);
  if(process.env.STUDENT_BROWSER_TEST_MODULE){
   const {chromium}=await import(process.env.STUDENT_BROWSER_TEST_MODULE);
   const browser=await chromium.launch({executablePath:process.env.STUDENT_BROWSER_EXECUTABLE,headless:true});
   try{
    const page=await browser.newPage();
    page.setDefaultTimeout(6000);
    const errors:string[]=[];page.on('pageerror',(e:Error)=>errors.push(e.message));
    await page.goto(app.url+'/student/');
    await page.getByLabel('School name').fill('Fixture School');
    await page.getByLabel('Student identifier').fill('0001');
    await page.getByLabel('Password').fill(pwd);
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await page.getByRole('heading',{name:'My academics'}).waitFor();
    for(const width of [1280,390]){
     await page.setViewportSize({width,height:840});
     for(const label of ['Home','My Learning','My Work','My Schedule','Study Planner','My Progress','Teachers & Requests','My Records']){
      await page.locator('nav').getByRole('button',{name:label,exact:true}).click();
      assert.ok(await page.locator('main section').count()>0,label);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Overflow on '+label+' at '+width);
     }
    }
    await page.getByRole('button',{name:'Assistant',exact:true}).click();
    await page.getByLabel('Your request').fill('Add task: Browser check');
    await page.getByRole('button',{name:'Run request'}).click();
    await page.getByText('Browser check',{exact:true}).waitFor();
    assert.deepEqual(errors,[]);
   }finally{await browser.close();}
  }
 }finally{await app.close();await rm(folder,{recursive:true,force:true});}
});
