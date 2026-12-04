import test from 'node:test';
import assert from 'node:assert/strict';
import {approve, propose, respond, timetable, type Case} from './workflow.ts';
function open():Case{
 const item:Case={id:'test',title:'Coverage',date:'2026-12-07',goal:'Arrange coverage',plan:null,history:[],events:[],excluded:{},closed:false};
 propose(item);return item;
}
test('approval validates conflicts and refuses stale and duplicate approvals',()=>{
 const item=open();
 assert.throws(()=>approve(item,0,{}),/out of date/);
 assert.throws(()=>approve(item,1,{p2:'shah'}),/no longer eligible/);
 assert.equal(item.plan!.approved,false);
 approve(item,1,{});
 assert.throws(()=>approve(item,1,{}),/out of date/);
 assert.equal(item.plan!.rows.filter(row=>row.handoff&&row.notice).length,6);
});
test('a decline after restart changes the affected period and preserves the other assignments',()=>{
 let item=open();
 approve(item,1,{});
 item=JSON.parse(JSON.stringify(item));
 const before=structuredClone(item.plan!.rows);
 respond(item,'p1','decline');
 assert.equal(item.plan!.version,2);
 assert.equal(item.plan!.approved,false);
 assert.equal(item.plan!.rows[0].teacher,'reddy');
 assert.deepEqual(item.plan!.rows.slice(1),before.slice(1));
 approve(item,2,{});
 for(const period of timetable){respond(item,period.id,'accept');respond(item,period.id,'verify',period.id!=='p1');}
 assert.equal(item.closed,true);
 assert.match(item.plan!.rows[0].recovery!,/Linear equations/);
});
test('no eligible replacement escalates with a coordinator deadline',()=>{
 const item=open();
 item.excluded.p1=['shah','reddy','patel','iyer'];
 propose(item,['p1']);
 approve(item,2,{});
 assert.equal(item.plan!.rows[0].status,'escalated');
 assert.equal(item.plan!.rows[0].deadline,'2026-12-07 09:00');
});

