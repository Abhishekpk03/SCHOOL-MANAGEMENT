import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {GeminiReasoner,type ModelInput,type Reasoner} from './agents-model.ts';
import {createAgentRuntime} from './agents-runtime.ts';
import {makeTools,type Event} from './agents-tools.ts';
import {approve,propose,respond,type Case} from './workflow.ts';
import {seed,mutate,record,schoolDate,students,type State} from './school.ts';

function setup(model?:Reasoner){
 const db=new DatabaseSync(':memory:');
 const state:State={cases:[],support:[],school:seed()};
 const runtime=createAgentRuntime(db,()=>state,model);
 const e=(type:string,entity='school',role:Event['role']='coordinator',subjectIds?:string[]):Event=>({id:crypto.randomUUID(),type,entity,role,subjectIds,at:new Date().toISOString()});
 return {db,state,runtime,e};
}
function coverage():Case{
 const item:Case={id:'case',date:schoolDate(1),title:'Coverage',goal:'',plan:null,history:[],events:[],excluded:{},closed:false};
 propose(item);return item;
}
test('LangGraph invokes configured Gemini for relevant agents and checks authoritative approval',async()=>{
 const received:{prompt:string;context:any}[]=[];
 const provider=new GeminiReasoner(' fake-key ',' models/gemini-3.5-flash-lite ',async(url,init)=>{
  assert.equal(String(url),'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
  assert.equal(init?.method,'POST');
  assert.equal(new Headers(init?.headers).get('x-goog-api-key'),'fake-key');
  const payload=JSON.parse(String(init?.body)), context=JSON.parse(payload.contents[0].parts[0].text);
  const schema=payload.generationConfig.responseJsonSchema;
  assert.equal(payload.generationConfig.responseMimeType,'application/json');
  assert.equal(schema.type,'object');
  const output=context.permitted?{agents:context.required,summary:'Scoped staffing review.'}:{summary:'Review verified records.',next:'review',focus:schema.properties.focus.enum[0]};
  received.push({prompt:payload.systemInstruction.parts[0].text,context});
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{thought:true,text:'Ignored'},{text:JSON.stringify(output)}]}}]});
 });
 const {state,runtime,e}=setup(provider);
 const item=coverage();state.cases.push(item);
 const job=e('COVERAGE_PROPOSED',item.id);runtime.enqueue(job);runtime.enqueue(job);
 assert.equal(await runtime.step(),true);
 assert.equal(await runtime.step(),false);
 const run=runtime.dashboard().runs[0];
 assert.equal(run.status,'complete');
 assert.deepEqual(run.selected,['teacher','timetable']);
 assert.equal(run.approval?.status,'pending');
 assert.equal(item.plan?.approved,false);
 assert.equal(received.length,3);
 assert.ok(run.trace.some(row=>row.agent==='master'&&row.mode===provider.name));
 assert.ok(run.findings.every(finding=>finding.mode===provider.name));
 assert.deepEqual(received[2].context.validatedHandoffs.map((f:any)=>f.agent),['teacher']);
 assert.doesNotMatch(JSON.stringify(received),/Rohan|Ishaan|shah/);
 assert.throws(()=>approve(item,1,{p2:'shah'}),/no longer eligible/);
 approve(item,1,{});
 assert.equal(runtime.dashboard().runs[0].approval?.status,'approved');
});

test('queued coverage reviews stay linked to the version proposed by their event',async()=>{
 const {state,runtime}=setup();
 const item=coverage();state.cases.push(item);
 record(state.school!,'coordinator','COVERAGE_PROPOSED',item.id,'Initial plan');
 runtime.enqueueNew(undefined,state,'coordinator');
 approve(item,1,{});
 respond(item,'p1','decline');
 await runtime.step();
 const run=runtime.dashboard().runs[0];
 assert.equal(run.approval?.version,1);
 assert.equal(run.approval?.status,'superseded');
 assert.equal(item.plan?.version,2);
 assert.equal(item.plan?.approved,false);
});

test('substitute rejection reaches monitoring and preserves unaffected assignments',async()=>{
 const {state,runtime,e}=setup();
 const item=coverage();state.cases.push(item);
 approve(item,1,{});
 const preserved=item.plan!.rows.slice(1);
 respond(item,'p1','decline');
 runtime.enqueue(e('COVERAGE_REPLANNED',item.id,'teacher'));
 await runtime.step();
 const run=runtime.dashboard().runs[0];
 assert.deepEqual(run.selected,['teacher','timetable','monitor']);
 assert.ok(run.trace.some(row=>row.kind==='replan'));
 assert.ok(run.findings.some(f=>f.agent==='monitor'&&/1 assignments changed/.test(f.summary)));
 assert.deepEqual(item.plan!.rows.slice(1),preserved);
 assert.equal(run.approval?.version,2);
});

test('attendance submits scoped signals; communication requires staff approval and is demo-only',async()=>{
 const {state,runtime,e}=setup();
 const rows=Object.fromEntries(students.filter(p=>p.group==='8A').map(p=>[p.id,p.id==='s1'?'Absent':'Present']));
 mutate(state.school!,'teacher',{action:'attendance',date:schoolDate(),rows,period:1,group:'8A',key:'test'});
 runtime.enqueueNew(undefined,state,'teacher');
 await runtime.step();
 let run=runtime.dashboard().runs[0];
 assert.deepEqual(run.selected,['attendance','support']);
 assert.match(run.findings[1].summary,/1 attendance/);
 state.support.push({id:'support',student:'s1',evidence:'Recorded attendance',owner:'Coordinator',draft:'Please arrange a check-in.',review:schoolDate(7),status:'active',outcome:''});
 const job=e('SUPPORT_APPROVE','support');
 runtime.enqueue(job);
 await runtime.step();
 run=runtime.dashboard().runs[0];
 assert.equal(run.approval?.kind,'communication');
 assert.equal(run.approval?.status,'pending');
 assert.throws(()=>runtime.confirmCommunication(state,job.id,'parent','approve'),/permission/);
 runtime.confirmCommunication(state,job.id,'principal','approve');
 assert.equal(runtime.dashboard().runs[0].decision?.decision,'approved · simulated dispatch recorded');
 assert.throws(()=>runtime.confirmCommunication(state,job.id,'principal','approve'),/already reviewed/);
 const rejected=e('SUPPORT_APPROVE','another-support');
 state.support.push({...state.support[0],id:rejected.entity});
 runtime.enqueue(rejected);
 await runtime.step();
 runtime.confirmCommunication(state,rejected.id,'coordinator','reject');
 assert.equal(runtime.dashboard().runs.find(row=>row.id===rejected.id)?.approval?.status,'rejected');
});

test('specialists use their assigned tools and parent homework events stay scoped to the submitting child',async()=>{
 const {state,runtime,e}=setup();
 const d=state.school!;
 const item=coverage();state.cases.push(item);
 mutate(d,'parent',{action:'submit',id:'a1',student:'s1',text:'Private homework notes'},'s1','PAR001');
 const submitted=d.activity[0];
 runtime.enqueueNew(undefined,state,'parent');
 await runtime.step();
 const homework=runtime.dashboard().runs.find(run=>run.id===submitted.id)!;
 assert.deepEqual(homework.selected,['academic']);
 assert.equal(homework.findings[0].mode,'Deterministic fallback');
 assert.match(homework.findings[0].summary,new RegExp(`^${d.marks.filter(mark=>mark.student==='s1').length} relevant mark records and 1 linked assignments`));
 assert.doesNotMatch(JSON.stringify(homework),/Ishaan|Tara|Private homework|PAR001/);
 const tools=makeTools(()=>state,()=> 'none');
 assert.throws(()=>tools('academic','finance_inventory',e('FINANCE_REVIEW')),/allowlist/);
 assert.throws(()=>tools('monitor','coverage_progress',e('COVERAGE_REPLANNED',item.id,'parent')),/scope/);
 assert.deepEqual(tools('academic','academic_summary',e('ASSIGNMENT_SUBMITTED','a1','parent',['s1','s2'])).facts,
  {marks:0,assignments:0,avg:null});

 const checks=[
  [e('ATTENDANCE_SUBMITTED','8A','teacher',['s1']),['attendance','support'],['attendance_summary','support_evidence']],
  [e('COVERAGE_PROPOSED',item.id),['teacher','timetable','resource'],['eligible_substitutes','timetable_check','room_usage']],
  [e('CLASS_VERIFIED',item.id),['monitor'],['coverage_progress','verification_state']],
  [e('SUPPORT_REFERRED'),['support','communication'],['support_evidence','communication_status']],
  [e('FINANCE_REVIEW'),['finance'],['finance_inventory']]
 ] as const;
 for(const [job,specialists,toolNames] of checks){
  runtime.enqueue(job);
  await runtime.step();
  const run=runtime.dashboard().runs.find(row=>row.id===job.id)!;
  assert.equal(run.status,'complete');
  assert.deepEqual(run.findings.map(finding=>finding.agent),specialists);
  assert.deepEqual(run.trace.filter(row=>row.ok).map(row=>row.tool),['event_scope',...toolNames]);
  assert.ok(run.trace.some(row=>row.task==='Verify'));
 }
});

test('worker recovers persisted state and labels provider failures',async()=>{
 const broken:Reasoner={name:'Gemini mock',async generate(_input:ModelInput){throw Error('down');}};
 const {db,state,runtime,e}=setup(broken);
 const event=e('RESOURCE_REVIEW');
 runtime.enqueue(event);
 const recreated=createAgentRuntime(db,()=>state,broken);
 await recreated.step();
 assert.equal(recreated.dashboard().runs[0].status,'complete');
 assert.equal(recreated.dashboard().runs[0].findings[0].mode,'Deterministic fallback');
 const forbidden=e('FINANCE_REVIEW','school','parent');
 assert.throws(()=>makeTools(()=>state,()=> 'none')('finance','finance_inventory',forbidden),/permission|scope/);
 recreated.enqueue(forbidden);
 await recreated.step();
 const failed=recreated.dashboard().runs[0];
 assert.equal(failed.status,'failed');
 assert.ok(failed.trace.some(row=>row.ok===false));
 for(const attempt of [2,3]){
  assert.equal(recreated.retry(forbidden.id),true);
  await recreated.step();
  assert.equal(recreated.dashboard().runs[0].status,'failed');
  assert.equal(recreated.dashboard().runs[0].attempts,attempt);
 }
 assert.equal(recreated.retry(forbidden.id),false);
});

test('Gemini retries transient errors once and never retries denied credentials',async()=>{
 let requests=0;
 const sample:ModelInput={instructions:'Test',context:{},schema:{type:'object'}};
 const provider=new GeminiReasoner('test','gemini-2.5-flash',async()=>{requests++;return new Response('',{status:requests===1?429:401});});
 await assert.rejects(()=>provider.generate(sample),/401/);
 assert.equal(requests,2);
});

test('Gemini HTTP 404 enables deterministic fallback without exposing the provider error body',async()=>{
 let requests=0;
 const provider=new GeminiReasoner('test',undefined,async()=>{
  requests++;
  return Response.json({error:{message:'Private provider details'}},{status:404});
 });
 const {runtime,e}=setup(provider);
 runtime.enqueue(e('RESOURCE_REVIEW'));
 await runtime.step();
 const run=runtime.dashboard().runs[0];
 assert.equal(run.status,'complete');
 assert.equal(requests,2); // One request for the orchestrator and one for the specialist.
 assert.equal(run.findings[0].mode,'Deterministic fallback');
 assert.match(run.findings[0].summary,/HTTP 404.*GEMINI_MODEL/);
 assert.doesNotMatch(JSON.stringify(run),/Private provider details/);
});

test('an expired worker lease resumes the saved graph phase',async()=>{
 const seen:unknown[]=[];
 const model:Reasoner={name:'Gemini mock',async generate(input){seen.push(input.context);throw Error('Unavailable');}};
 const {db,runtime,e}=setup(model);
 const event=e('FINANCE_REVIEW');runtime.enqueue(event);
 const pending=db.prepare('SELECT memory FROM agent_runs WHERE id=?').get(event.id)!;
 const memory=JSON.parse(String(pending.memory));
 memory.phase='agent';memory.selected=['finance'];memory.active='finance';memory.task='Evaluating evidence';
 memory.trace=[{kind:'lifecycle',at:event.at,agent:'master',task:'Observe',summary:'Previously checkpointed observation'}];
 db.prepare("UPDATE agent_runs SET status='running', attempts=1, lease_until=0, memory=? WHERE id=?").run(JSON.stringify(memory),event.id);
 await runtime.step();
 const completed=runtime.dashboard().runs[0];
 assert.equal(completed.status,'complete');
 assert.equal(completed.attempts,2);
 assert.equal(completed.trace[0].summary,'Previously checkpointed observation');
 assert.equal(seen.length,1);
 assert.equal((seen[0] as {agent:string}).agent,'finance');
});

test('a worker with an expired lease cannot replace a recovered run',async()=>{
 let signalEntered!:()=>void;
 let sendReply!:(value:unknown)=>void;
 const entered=new Promise<void>(resolve=>{signalEntered=resolve;});
 const reply=new Promise<unknown>(resolve=>{sendReply=resolve;});
 const model:Reasoner={name:'Gemini mock',async generate(){signalEntered();return reply;}};
 const {db,state,runtime,e}=setup(model);
 const event=e('FINANCE_REVIEW');runtime.enqueue(event);
 const previous=runtime.step();
 try {
  await entered;
  db.prepare('UPDATE agent_runs SET lease_until=0 WHERE id=?').run(event.id);
  const recovery=createAgentRuntime(db,()=>state);
  assert.equal(await recovery.step(),true);
  const recovered=recovery.dashboard().runs[0];
  assert.equal(recovered.status,'complete');
  assert.equal(recovered.attempts,2);
  sendReply({agents:['finance'],summary:'Stale response'});
  await previous;
  assert.deepEqual(recovery.dashboard().runs[0],recovered);
 } finally {
  sendReply(null);
  await previous;
 }
});
