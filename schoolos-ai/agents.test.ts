import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {GeminiReasoner,type ModelInput,type Reasoner} from './agents-model.ts';
import {createAgentRuntime} from './agents-runtime.ts';
import {makeTools,type Event} from './agents-tools.ts';
import {approve,propose,respond,type Case} from './workflow.ts';
import {seed,mutate,schoolDate,students,type State} from './school.ts';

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
 const provider=new GeminiReasoner('fake-key','gemini-2.5-flash',async(url,init)=>{
  assert.match(String(url),/generativelanguage.googleapis.com/);
  assert.equal(new Headers(init?.headers).get('x-goog-api-key'),'fake-key');
  const payload=JSON.parse(String(init?.body)), context=JSON.parse(payload.contents[0].parts[0].text);
  received.push({prompt:payload.systemInstruction.parts[0].text,context});
  const schema=payload.generationConfig.responseSchema;
  const output=context.permitted?{agents:context.required,summary:'Scoped staffing review.'}:{summary:'Review verified records.',next:'review',focus:schema.properties.focus.enum[0]};
  return Response.json({candidates:[{content:{parts:[{text:JSON.stringify(output)}]}}]});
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
 assert.deepEqual(received[2].context.validatedHandoffs.map((f:any)=>f.agent),['teacher']);
 assert.doesNotMatch(JSON.stringify(received),/Rohan|Ishaan|shah/);
 assert.throws(()=>approve(item,1,{p2:'shah'}),/no longer eligible/);
 approve(item,1,{});
 assert.equal(runtime.dashboard().runs[0].approval?.status,'approved');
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
 assert.equal(recreated.retry(forbidden.id),true);
});

test('Gemini retries transient errors once and never retries denied credentials',async()=>{
 let requests=0;
 const sample={instructions:'Test',context:{},schema:{type:'OBJECT'}};
 const provider=new GeminiReasoner('test','gemini-2.5-flash',async()=>{requests++;return new Response('',{status:requests===1?429:401});});
 await assert.rejects(()=>provider.generate(sample),/401/);
 assert.equal(requests,2);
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
