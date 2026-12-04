import test from 'node:test';
import assert from 'node:assert/strict';
import {mutate,reply,schoolDate,seed,students,view,publishedSchedule} from './school.ts';
import {approve,propose,type Case,timetable} from './workflow.ts';

test('attendance updates role-scoped records and evidence and records safe corrections',()=>{
 const d=seed(), date=schoolDate(), rows=Object.fromEntries(students.filter(p=>p.group==='8A').map(p=>[p.id,p.id==='s1'?'Absent':'Present']));
 const request={action:'attendance',date,rows,period:1,group:'8A',key:'once'};
 mutate(d,'teacher',request);mutate(d,'teacher',request);
 assert.equal(d.activity.length,1);
 assert.match(d.signals.find(r=>r.student==='s1')!.evidence,/Absent/);
 assert.equal(view(d,'parent','s1').attendance.find(r=>r.date===date)?.status,'Absent');
 assert.deepEqual([...new Set(view(d,'parent','s1').students.map(p=>p.id))],['s1']);
 assert.throws(()=>mutate(d,'teacher',{...request,key:'correct',rows:{...rows,s1:'Present'}}),/reason/);
 mutate(d,'teacher',{...request,key:'correct',rows:{...rows,s1:'Present'},reason:'Late register confirmation'});
 assert.equal(d.activity[0].type,'ATTENDANCE_CORRECTED');
 assert.match(JSON.stringify(d.activity[0].payload?.previous),/Absent/);
 assert.throws(()=>mutate(d,'parent',{...request,key:'bad'}),/authorized class/);
});

test('assignment grading updates the linked academic record',()=>{
 const d=seed();
 mutate(d,'teacher',{action:'assignment',group:'8A',due:schoolDate(1),title:'Practice',instructions:'Questions 1–3',subject:'Mathematics'});
 const task=d.assignments.at(-1)!;
 mutate(d,'parent',{action:'submit',id:task.id,student:'s1',text:'Questions completed'},'s1');
 mutate(d,'teacher',{action:'grade',id:task.id,student:'s1',score:0});
 assert.equal(d.marks.at(-1)?.score,0);
 assert.throws(()=>mutate(d,'parent',{action:'submit',id:task.id,student:'s1',text:'Update'},'s1'),/Graded work/);
 assert.equal(d.activity[0].type,'ASSIGNMENT_GRADED');
});

test('assistant uses the signed-in scope and Kolkata date',()=>{
 const d=seed();
 assert.match(reply(d,'teacher','What is my timetable tomorrow?').text,new RegExp(schoolDate(1)));
 assert.match(reply(d,'teacher','How do I mark attendance?').text,/Submit attendance/);
 assert.match(reply(d,'teacher','Write a Python program to sort an array').text,/I can help/);
 assert.equal(reply(d,'parent','What is my timetable tomorrow?').page,null);
});

test('leave scopes the solver and publication consistently',()=>{
 const date=schoolDate(1), d=seed(), periods=timetable.filter(p=>p.absent==='rao');
 const item:Case={id:'case',date,title:'Coverage',goal:'cover',periods,unavailable:['rao'],excluded:{},events:[],history:[],plan:null,closed:false};
 propose(item);approve(item,1,{});
 const row=item.plan!.rows[0];
 assert.notEqual(row.teacher,'rao');
 assert.equal(publishedSchedule(d,[item],'principal',date).find(p=>p.id===row.period)!.published,row.teacher);
});
