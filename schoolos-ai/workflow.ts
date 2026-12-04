export type Staff = {id:string; name:string; subjects:string[]; busy:number[]; load:number; limit:number};
export type Period = {id:string; slot:number; time:string; group:string; subject:string; room:string; absent:string; lesson:string};
export type Assignment = {period:string; teacher:string|null; status:'proposed'|'awaiting'|'accepted'|'declined'|'covered'|'escalated'; alternatives:string[]; handoff?:string; notice?:string; recovery?:string; deadline?:string};
export type Plan = {version:number; approved:boolean; rows:Assignment[]};
export type Entry = {id:string; title:string; detail:string; at:string};
export type Case = {id:string; title:string; goal:string; date:string; plan:Plan|null; history:Plan[]; events:Entry[]; excluded:Record<string,string[]>; closed:boolean; periods?:Period[]; unavailable?:string[]};
export type Support = {id:string; student:string; evidence:string; owner:string; draft:string; review:string; status:'review'|'active'|'closed'; outcome:string; recommendation?:string; taskDone?:boolean; sourceDate?:string; kind?:string};
export const people:Staff[]=[
{id:'rao',name:'Meera Rao',subjects:['Mathematics'],busy:[],load:3,limit:5},
{id:'sen',name:'Arjun Sen',subjects:['Science'],busy:[],load:3,limit:5},
{id:'nair',name:'Diya Nair',subjects:['English'],busy:[],load:3,limit:5},
{id:'shah',name:'Rohan Shah',subjects:['Mathematics','Science'],busy:[3],load:2,limit:4},
{id:'patel',name:'Anika Patel',subjects:['Mathematics','English'],busy:[2],load:3,limit:5},
{id:'das',name:'Vikram Das',subjects:['Science','English'],busy:[1],load:2,limit:4},
{id:'iyer',name:'Leela Iyer',subjects:['Mathematics','Science','English'],busy:[],load:4,limit:6},
{id:'reddy',name:'Kavya Reddy',subjects:['Mathematics'],busy:[2,3,4],load:4,limit:5}];
export const timetable:Period[]=[
{id:'p1',slot:1,time:'09:00',group:'8A',subject:'Mathematics',room:'204',absent:'rao',lesson:'Linear equations practice'},
{id:'p2',slot:1,time:'09:00',group:'7B',subject:'Science',room:'Lab 1',absent:'sen',lesson:'States of matter'},
{id:'p3',slot:2,time:'10:00',group:'9A',subject:'English',room:'306',absent:'nair',lesson:'Comparative essay workshop'},
{id:'p4',slot:3,time:'11:15',group:'8B',subject:'Mathematics',room:'205',absent:'rao',lesson:'Graphing linear functions'},
{id:'p5',slot:3,time:'11:15',group:'9B',subject:'Science',room:'Lab 2',absent:'sen',lesson:'Electric circuits'},
{id:'p6',slot:4,time:'13:00',group:'7A',subject:'English',room:'101',absent:'nair',lesson:'Reading comprehension'}];
export const leave=['rao','sen','nair'];
export function entry(title:string,detail:string):Entry {
return {id:crypto.randomUUID(),title,detail,at:new Date().toISOString()};
}
export function candidates(period:Period, rows:Assignment[], excluded:string[], unavailable=leave, periods=timetable) {
return people.filter(person=>!unavailable.includes(person.id) && !excluded.includes(person.id) &&
person.subjects.includes(period.subject) && !person.busy.includes(period.slot) &&
person.load+rows.filter(row=>row.teacher===person.id).length<person.limit &&
!rows.some(row=>row.teacher===person.id && periods.find(item=>item.id===row.period)?.slot===period.slot))
.sort((a,b)=>a.load+rows.filter(row=>row.teacher===a.id).length-b.load-rows.filter(row=>row.teacher===b.id).length);
}
export function propose(item:Case, changed=(item.periods??timetable).map(period=>period.id)) {
const periods=item.periods??timetable;
const previous=item.plan;
const rows=(previous?.rows??[]).filter(row=>!changed.includes(row.period));
for(const period of periods.filter(period=>changed.includes(period.id))){
const options=candidates(period,rows,item.excluded[period.id]??[],item.unavailable??leave,item.periods??timetable).map(person=>person.id);
rows.push({period:period.id,teacher:options[0]??null,status:'proposed',alternatives:options});
}
if(previous) item.history.push(structuredClone(previous));
item.plan={version:(previous?.version??0)+1,approved:false,rows:rows.sort((a,b)=>a.period.localeCompare(b.period))};
item.events.unshift(entry(previous?'Targeted revision ready':'Plan ready for review',previous?changed.length+' period reopened. Existing assignments carried forward.':'Checked '+changed.length+' periods against approved leave, subject qualifications, availability and workload.'));
}
export function approve(item:Case, version:number, edits:Record<string,string>) {
const plan=item.plan;
if(!plan || plan.version!==version || plan.approved || item.closed) throw Error('This plan is out of date. Open the current plan.');
const rows=plan.rows.filter(row=>row.status!=='proposed').map(row=>({...row}));
for(const row of plan.rows.filter(row=>row.status==='proposed')){
const period=(item.periods??timetable).find(period=>period.id===row.period)!;
const teacher=edits[row.period]??row.teacher;
if(teacher && !candidates(period,rows,item.excluded[row.period]??[],item.unavailable??leave,item.periods??timetable).some(person=>person.id===teacher)) throw Error('The selected teacher is no longer eligible for '+period.group+'.');
rows.push({...row,teacher,status:teacher?'awaiting':'escalated',handoff:teacher?period.lesson:undefined,notice:teacher?'Simulated notification recorded':undefined,deadline:teacher?undefined:item.date+' '+period.time});
}
item.plan={version,approved:true,rows:rows.sort((a,b)=>a.period.localeCompare(b.period))};
if(rows.length&&rows.every(row=>['covered','escalated'].includes(row.status)))item.closed=true;
item.events.unshift(entry('Plan v'+version+' approved','Timetable updated. Lesson handoffs and simulated notifications recorded. Unfilled periods assigned to the coordinator.'));
}
export function respond(item:Case, period:string, action:string, delivered=true) {
const row=item.plan?.rows.find(row=>row.period===period);
if(!row || item.closed) throw Error('Assignment unavailable.');
if(action==='decline' && ['awaiting','accepted'].includes(row.status)){
row.status='declined'; item.excluded[period]=[...(item.excluded[period]??[]),row.teacher!];
item.events.unshift(entry('Substitute declined',people.find(person=>person.id===row.teacher)?.name+' declined '+period.toUpperCase()+'.'));
propose(item,[period]);
}else if(action==='accept' && row.status==='awaiting'){
row.status='accepted';item.events.unshift(entry('Assignment acknowledged',period.toUpperCase()+' substitute accepted the handoff.'));
}else if(action==='verify' && row.status==='accepted'){
row.status='covered';if(!delivered)row.recovery='Reschedule '+(item.periods??timetable).find(item=>item.id===period)?.lesson;item.events.unshift(entry('Class verified',period.toUpperCase()+(delivered?' was taught as planned.':' was covered. Lesson recovery task created.')));
}else throw Error('That action does not match the assignment status.');
if(item.plan?.approved && item.plan.rows.every(row=>['covered','escalated'].includes(row.status))){
item.closed=true;item.events.unshift(entry('Case closed','Every period is verified or escalated to the coordinator.'));
}
}
