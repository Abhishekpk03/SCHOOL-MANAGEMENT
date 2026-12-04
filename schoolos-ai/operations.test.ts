
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createStaffPlatform} from './staff.ts';
import {createHub} from './hub.ts';
import {createOperations} from './operations.ts';

test('Phase 3 HTTP workflow scopes students, serializes simultaneous acceptance, and persists an override',{timeout:30000},async()=>{
 const folder=await mkdtemp(join(tmpdir(),'school-operations-'));
 const config={school:'',token:'isolated-fixture-agent-token-only'};
 const pwd='fixture-password-only';
 async function launch(){
  const db=new DatabaseSync(join(folder,'test.db'));
  const staff=createStaffPlatform(db,{setupKey:'isolated-operations-fixture'}),hub=createHub(db,staff),ops=createOperations(db,staff,config);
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
  assert.equal((await expect(s1(st+'workspace'))).assignments[0].id,assignment.id);
  assert.equal((await expect(s2(st+'workspace'))).assignments.length,0);
  await expect(s1(st+'submit',{id:assignment.id,body:'Fixture completion'}));
  await expect(absent(op+'assignment',{action:'grade',id:assignment.id,student:'0001',score:9,feedback:'Good'}));
  assert.equal((await expect(s1(st+'workspace'))).assignments[0].score,9);
  await expect(absent(op+'instruction',{action:'attendance',period,date,student:'0002',status:'present'}),403);
  await expect(absent(op+'instruction',{action:'attendance',period,date,student:'0001',status:'present'}));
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
  const latest=(await expect(service(agent+'events'))).events;
  assert.ok(latest.some((e:any)=>e.type==='SUBSTITUTION_DECLINED'));
  assert.ok(latest.some((e:any)=>e.type==='SUBSTITUTION_EXPIRED'));
  assert.ok(latest.some((e:any)=>e.type==='REPLANNING_REQUIRED'&&e.entity===third.id));
  await app.close();app=await launch();
  assert.equal((await expect(service(agent+'outcome?id='+payload.id))).reservation.status,'confirmed');
  assert.match(await expect(service(agent+'leave-letter?id='+leave.id)),/Fixture leave contents/);
  assert.equal((await expect(s1(st+'workspace'))).assignments[0].id,assignment.id);
 }finally{await app.close();await rm(folder,{recursive:true,force:true});}
});
