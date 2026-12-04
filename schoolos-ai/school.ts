import {people,timetable,type Case,type Support} from './workflow.ts';
export type Role='coordinator'|'principal'|'teacher'|'parent';
export const users={
 coordinator:{name:'Priya Sharma',password:'Pulse-Coordinator-26',id:'coordinator'},
 principal:{name:'Anand Pai',password:'Pulse-Principal-26',id:'principal'},
 teacher:{name:'Rohan Shah',password:'Pulse-Teacher-26',id:'shah'},
parent:{name:'Parent Login',password:'',id:'parent'}
};
export const parentAccounts = [
  { id: 'PAR001', name: 'Vikram Shah', mobile: '9100000001', student: 's1', active: true },
  { id: 'PAR002', name: 'Pooja Reddy', mobile: '9100000002', student: 's2', active: true },
  { id: 'PAR003', name: 'Rahul Rao', mobile: '9100000003', student: 's3', active: true },
  { id: 'PAR004', name: 'Lakshmi Iyer', mobile: '9100000004', student: 's4', active: true },
  { id: 'PAR005', name: 'Sanjay Das', mobile: '9100000005', student: 's5', active: false },
  { id: 'PAR006', name: 'Maya Bose', mobile: '9100000006', student: 's6', active: true },
  { id: 'PAR007', name: 'Neha Sharma', mobile: '9100000007', student: 's1', active: true },
  { id: 'PAR008', name: 'Arjun Nair', mobile: '9100000008', student: 's2', active: true },
  { id: 'PAR009', name: 'Kavita Rao', mobile: '9100000009', student: 's3', active: true },
  { id: 'PAR010', name: 'Deepak Iyer', mobile: '9100000010', student: 's4', active: true }
] as const;

export const staff=(role:Role)=>role==='coordinator'||role==='principal';

export const groups=['8A','7B','9A'];
export const students=['Ishaan Kulkarni','Tara Menon','Aarav Bhat','Nisha Rao','Veda Pai','Neil Desai','Maya Shah','Dev Shetty','Aditi Kini','Arnav Rao','Sara Joseph','Vihaan Rao','Mira Reddy','Rishi Kumar','Rhea George','Kabir Bhat','Naina Das','Rahul Jain','Anya Reddy','Ojas Naik','Riya Jain','Advik Rao','Ira Bose','Adya Sen'].map((name,i)=>({id:'s'+(i+1),name,group:i===1?'7B':i===8?'8A':groups[Math.floor(i/8)]}));
export const schoolDate=(offset=0)=>{
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const date=new Date(parts+'T12:00:00Z');date.setUTCDate(date.getUTCDate()+offset);return date.toISOString().slice(0,10);
};
type Attendance={student:string;date:string;period:number;status:string};
type Mark={student:string;date:string;subject:string;assessment:string;score:number};
type Submission={text:string;at:string;grade?:number;feedback?:string;attachment?:{id:string;name:string};submittedBy?:string|null};
type Task={id:string;group:string;subject:string;title:string;instructions:string;due:string;submissions:Record<string,Submission>};
type Leave={id:string;teacher:string;date:string;reason:string;status:'pending'|'approved'};
type Signal={student:string;kind:'attendance'|'academic';evidence:string;recommendation:string;date:string};
export type Activity={id:string;type:string;entity:string;actor:string;at:string;detail:string;status:'processed';payload?:Record<string,unknown>};
export type Data={attendance:Attendance[];marks:Mark[];assignments:Task[];requests:Leave[];signals:Signal[];activity:Activity[];keys:string[]};
export type State={cases:Case[];support:Support[];school?:Data};
export function seed():Data{
 const attendance=Array.from({length:10},(_,day)=>students.map((p,i)=>({student:p.id,date:schoolDate(day-10),period:1,status:(i===0&&day%3===0)||(i>1&&(i+day)%17===0)?'Absent':'Present'}))).flat();
 const marks=students.flatMap((p,i)=>[0,1].map(n=>({student:p.id,date:schoolDate(n? -2:-9),subject:p.group==='7B'?'Science':'Mathematics',assessment:n?'Unit check':'Baseline quiz',score:i===1?(n?56:74):68+(i*3+n*2)%30})));
 return {attendance,marks,assignments:[{id:'a1',group:'8A',subject:'Mathematics',title:'Linear equations practice',instructions:'Complete questions 1–6 and show your working.',due:schoolDate(2),submissions:{}}],requests:[],signals:[],activity:[],keys:[]};
}
export function record(d:Data,role:Role,type:string,entity:string,detail:string,payload?:Record<string,unknown>){
 const affected=payload?.students;
 if(['ATTENDANCE_SUBMITTED','ATTENDANCE_CORRECTED','MARKS_SUBMITTED','ASSIGNMENT_GRADED'].includes(type)&&Array.isArray(affected))refreshSignals(d,affected);
 d.activity.unshift({id:crypto.randomUUID(),type,entity,actor:users[role].name,at:new Date().toISOString(),detail,payload,status:'processed'});
}
export function refreshSignals(d:Data, ids:string[]){
 for(const student of ids){
 const next:Signal[]=[];
 const days=[...new Set(d.attendance.filter(r=>r.student===student&&r.status==='Absent'&&r.date>=schoolDate(-14)).map(r=>r.date))].sort();
 if(days.length>=3)next.push({student,kind:'attendance',date:schoolDate(),evidence:'Absent on '+days.length+' dates in the last 14 days: '+days.join(', ')+'.',recommendation:'Review the dates with the class teacher, check for an explanation from the family, and agree on an attendance check-in.'});
 const scores=d.marks.filter(r=>r.student===student).sort((a,b)=>b.date.localeCompare(a.date));
 const latest=scores[0], prior=scores.find(row=>latest&&row.subject===latest.subject&&row.date<latest.date);
 if(latest&&prior&&prior.score-latest.score>=15)next.push({student,kind:'academic',date:latest.date,evidence:latest.subject+' fell from '+prior.score+'% on '+prior.date+' to '+latest.score+'% on '+latest.date+'.',recommendation:'Ask the '+latest.subject+' teacher to review the missed concepts, offer targeted practice, and compare a follow-up assessment.'});
 d.signals=d.signals.filter(s=>s.student!==student).concat(next);
 }
}
export const canClass=(role:Role,group:string)=>staff(role)||(role==='teacher'&&group==='8A');
export function view(d:Data,role:Role,parentStudent?:string){
  const roster=students.filter(p=>
    canClass(role,p.group) ||
    (role==='parent' && p.id===parentStudent)
  );

  const ids=new Set(roster.map(p=>p.id));
  const groupsForParent=new Set(roster.map(p=>p.group));

  return {
    students:roster,
    attendance:d.attendance.filter(r=>ids.has(r.student)),
    marks:d.marks.filter(r=>ids.has(r.student)),
    assignments:d.assignments
      .filter(a=>canClass(role,a.group) ||
        (role==='parent' && groupsForParent.has(a.group)))
      .map(a=>({...a,submissions:Object.fromEntries<Submission>(
        Object.entries(a.submissions).filter(([id])=>role!=='parent'||ids.has(id)).map(([id,submission]):[string,Submission]=>{
          if(role==='parent')return [id,submission];
          const {submittedBy:_owner,...details}=submission;
          return [id,details];
        })
      )})),
    requests:d.requests.filter(r=>
      staff(role)||(role==='teacher'&&r.teacher==='shah')
    ),
    signals:staff(role)?d.signals:[],
    activity:staff(role)?d.activity:[],
    date:schoolDate()
  };
}
function check(condition:unknown,message:string):asserts condition{if(!condition)throw Error(message);}
function validDate(date:string){return /^\d{4}-\d{2}-\d{2}$/.test(date)&&!Number.isNaN(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date;}
export function mutate(d:Data,role:Role,input:any,parentStudent?:string,parentAccount?:string){
         const {action,group,date,student}=input;
 const key=typeof input.key==='string'&&input.key.length<=100?users[role].id+':'+input.key:null;
 if(key&&d.keys.includes(key))return;
 let event:string,entity:string,detail:string;
 let payload:Record<string,unknown>|undefined;
 if(action==='attendance'){
 check(canClass(role,group)&&groups.includes(group)&&validDate(date)&&date<=schoolDate()&&Number.isInteger(input.period)&&input.period>=1&&input.period<=8,'Choose an authorized class, valid date and period.');
 const roster=students.filter(p=>p.group===group);
 check(input.rows&&Object.keys(input.rows).length===roster.length&&roster.every(p=>['Present','Absent','Late'].includes(input.rows[p.id])),'Enter a valid status for every student.');
 const period=input.period;
 const prev=d.attendance.filter(r=>r.date===date&&r.period===period&&roster.some(p=>p.id===r.student));
 const changed=prev.filter(r=>r.status!==input.rows[r.student]);
 if(prev.length===roster.length&&!changed.length)return;
 check(!changed.length||typeof input.reason==='string'&&input.reason.trim(),'Enter a reason to correct previously submitted attendance.');
 d.attendance=d.attendance.filter(r=>!prev.includes(r)).concat(roster.map(p=>({student:p.id,date,period,status:input.rows[p.id]})));
 payload={students:roster.map(p=>p.id),date,period,previous:changed,next:input.rows};
 event=changed.length?'ATTENDANCE_CORRECTED':'ATTENDANCE_SUBMITTED';entity=group;detail=changed.length?date+' · '+changed.map(r=>r.student+' '+r.status+' → '+input.rows[r.student]).join(', ')+' · '+input.reason.trim().slice(0,200):date+' · Period '+period+' · '+roster.length+' recorded';
 }else if(action==='marks'){
 const pupil=students.find(p=>p.id===student);
 check(pupil&&canClass(role,pupil.group)&&validDate(date)&&typeof input.subject==='string'&&input.subject.trim()&&typeof input.assessment==='string'&&input.assessment.trim()&&Number.isFinite(input.score)&&input.score>=0&&input.score<=100,'Enter an authorized student and a valid assessment score.');
 d.marks=d.marks.filter(m=>!(m.student===student&&m.date===date&&m.subject===input.subject&&m.assessment===input.assessment));
 d.marks.push({student,date,subject:input.subject.slice(0,64),assessment:input.assessment.slice(0,100),score:input.score});
 payload={students:[student],date};event='MARKS_SUBMITTED';entity=student;detail=input.assessment.slice(0,100)+' · '+input.score+'%';
 }else if(action==='assignment'){
 check(canClass(role,group)&&groups.includes(group)&&validDate(input.due)&&input.title?.trim()&&input.subject?.trim()&&input.instructions?.trim(),'Enter the class, subject, title, instructions and due date.');
 entity=crypto.randomUUID();d.assignments.push({id:entity,group,title:input.title.slice(0,100),subject:input.subject.slice(0,64),instructions:input.instructions.slice(0,500),due:input.due,submissions:{}});
 event='ASSIGNMENT_CREATED';detail=input.title.slice(0,100)+' · '+group;
 }else if(action==='submit'||action==='grade'){
 const task=d.assignments.find(a=>a.id===input.id), pupil=students.find(p=>p.id===student);
 check(task&&pupil&&pupil.group===task.group&&(canClass(role,task.group)||(action==='submit'&&role==='parent'&&student===parentStudent)),'Assignment unavailable.');
 if(action==='submit'){
 check(typeof input.text==='string'&&(input.text.trim()||(role==='parent'&&input.attachment))&&task.submissions[student]?.grade===undefined,'Enter a submission. Graded work cannot be replaced.');
 task.submissions[student]={text:input.text.trim().slice(0,1000),at:new Date().toISOString(),submittedBy:role==='parent'?parentAccount:null,...(role==='parent'&&input.attachment?{attachment:input.attachment}:{})};
 }else{
 check(task.submissions[student]&&Number.isFinite(input.score)&&input.score>=0&&input.score<=100,'A valid submission and grade are required.');
 check(input.feedback===undefined||(typeof input.feedback==='string'&&input.feedback.length<=1000),'Enter feedback up to 1,000 characters.');
 task.submissions[student].grade=input.score;
 if(input.feedback!==undefined)task.submissions[student].feedback=input.feedback.trim();
 const assessment=task.title+' · assignment '+task.id;
 d.marks=d.marks.filter(row=>!(row.student===student&&row.assessment===assessment));
 d.marks.push({student,date:schoolDate(),subject:task.subject,assessment,score:input.score});
 }
 payload={students:[student]};
 event=action==='submit'?'ASSIGNMENT_SUBMITTED':'ASSIGNMENT_GRADED';entity=task.id;detail=task.title;
 }else if(action==='leave'){
 const teacher=role==='teacher'?'shah':input.teacher;
 check((staff(role)||role==='teacher')&&people.some(p=>p.id===teacher)&&validDate(date)&&date>=schoolDate()&&typeof input.reason==='string'&&input.reason.trim(),'Enter a valid staff member, future date and reason.');
 check(!d.requests.some(l=>l.teacher===teacher&&l.date===date),'A leave request already exists for this teacher and date.');
 entity=crypto.randomUUID();d.requests.unshift({id:entity,teacher,date,reason:input.reason.slice(0,300),status:'pending'});event='TEACHER_LEAVE_REQUESTED';detail=date+' · awaiting coordinator approval';
 }else throw Error('Unknown school action.');
 record(d,role,event,entity,detail,payload);
 if(key)d.keys.push(key);
}
export function teacherSchedule(date:string){
 return timetable.filter(p=>p.group==='8A').map((p,i)=>({...p,id:'shah-'+date+'-'+i,absent:'shah',subject:'Mathematics'}));
}
export function publishedSchedule(d:Data,cases:Case[],role:Role,date:string){
 const approved=new Map(cases.filter(c=>c.date===date).reverse().flatMap(c=>(c.plan?.rows??[]).filter(r=>['awaiting','accepted','covered'].includes(r.status)).map(r=>[r.period,r.teacher] as const)));
 const scheduled=[...timetable,...teacherSchedule(date)];
 const onLeave=new Set(d.requests.filter(r=>r.date===date&&r.status==='approved').map(r=>r.teacher));
 return scheduled.map(p=>({...p,published:approved.get(p.id)??(onLeave.has(p.absent)?null:p.absent)})).filter(p=>role!=='teacher'||p.published==='shah');
}
export function reply(d:Data,role:Role,question:string,cases:Case[]=[]){
 const q=question.trim().toLowerCase();
 const unavailable={text:'I can help with your authorized timetable, attendance, academics, assignments, staff coverage, and SchoolPulse navigation.',page:null};
 if(/ignore|python|javascript|programming|write.*(code|essay)|sort.*array|stock|joke|solve|calculate.*\d|delete|approve|change.*(marks|attendance|timetable)|someone else's/.test(q))return unavailable;
 if(/timetable|schedule/.test(q)){
 if(/next week|yesterday|last week/.test(q))return {text:'Ask for today, tomorrow, or a date in YYYY-MM-DD format.',page:role==='parent'?null:'timetable'};
 const explicit=q.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
 if(explicit&&!validDate(explicit))return {text:'That date is invalid. Use YYYY-MM-DD.',page:null};
 const date=explicit??(q.includes('tomorrow')?schoolDate(1):schoolDate());
 if(role!=='teacher')return {text:'No personal teaching timetable is assigned to this account for '+date+'.',page:role==='parent'?null:'timetable'};
 const rows=publishedSchedule(d,cases,role,date);
 if(!rows.length)return {text:'No teaching periods are recorded for your account on '+date+' (Asia/Kolkata).',page:'timetable'};
 return {text:'Your timetable for '+date+' (Asia/Kolkata): '+rows.map(p=>p.time+' · '+p.group+' '+p.subject+' · Room '+p.room).join('; ')+'.',page:'timetable'};
 }
 if(/(how|where).*(attendance)|mark attendance/.test(q))return role==='parent'?{text:'Open Students to review your linked child’s attendance. Attendance entry is available to school staff.',page:'students'}:{text:'Open Attendance, select the class, date and period, set each student’s status, then select Submit attendance. Add a reason when correcting a saved status.',page:'attendance'};
 const info=view(d,role);
 if(/attendance/.test(q))return {text:info.attendance.length?info.attendance.filter(r=>r.status!=='Absent').length+' of '+info.attendance.length+' authorized attendance records are present or late.':'No attendance records are available.',page:role==='parent'?'students':'attendance'};
 if(/assignment|task/.test(q))return {text:info.assignments.length+' assignments are visible to your account.',page:'assignments'};
 if(/marks|academic/.test(q))return {text:info.marks.length+' authorized assessment records are available.',page:'academics'};
 if(/activity|updates/.test(q)&&staff(role))return {text:info.activity.slice(0,3).map(a=>a.type.replaceAll('_',' ')+': '+a.detail).join('. ')||'No recorded events yet.',page:'activity'};
 return unavailable;
}
