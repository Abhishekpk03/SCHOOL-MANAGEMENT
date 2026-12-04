import {schoolDate,staff,view,type State,type Role} from './school.ts';
import {candidates,leave,timetable} from './workflow.ts';

export const agents={
 master:{name:'Master Orchestrator Agent',goal:'Choose relevant specialists and coordinate evidence dependencies.',tools:['event_scope']},
 attendance:{name:'Attendance Agent',goal:'Assess attendance patterns using recorded registers and identify signals that warrant staff review.',tools:['attendance_summary']},
 teacher:{name:'Teacher Management Agent',goal:'Check staffing and identify eligible substitutes with the school constraint solver.',tools:['eligible_substitutes']},
 timetable:{name:'Timetable Agent',goal:'Check period scope and scheduling conflicts without changing the timetable.',tools:['timetable_check']},
 academic:{name:'Academic Agent',goal:'Interpret recorded performance and assignment trends with evidence limits.',tools:['academic_summary']},
 support:{name:'Student Support Agent',goal:'Suggest proportionate supportive next steps for human review. Never diagnose or prescribe sanctions.',tools:['support_evidence']},
 communication:{name:'Communication Agent',goal:'Recommend the next communication step using the recorded approval state. Never contact a recipient.',tools:['communication_status']},
 finance:{name:'Finance Agent',goal:'Evaluate the availability and sufficiency of financial records. Never infer amounts or recommend an unsupported transaction.',tools:['finance_inventory']},
 resource:{name:'Resource Management Agent',goal:'Check room allocation overlaps and distinguish scheduled use from a confirmed booking.',tools:['room_usage']},
 monitor:{name:'Monitoring and Replanning Agent',goal:'Compare plan revisions and verify recorded outcomes. Distinguish acknowledgement, completion, conflict and escalation.',tools:['coverage_progress','verification_state']}
} as const;
export type Agent = keyof typeof agents;
export type Tool = (typeof agents)[Agent]['tools'][number];
export type Event = {id:string;type:string;entity:string;role:Role;at:string;subjectIds?:string[];coverageVersion?:number};
export type Evidence={summary:string;facts:Record<string,unknown>};
const routes:Record<string,Agent[]>={
 ATTENDANCE_SUBMITTED:['attendance','support'],ATTENDANCE_CORRECTED:['attendance','support'],
 MARKS_SUBMITTED:['academic','support'],ASSIGNMENT_CREATED:['academic'],ASSIGNMENT_SUBMITTED:['academic'],ASSIGNMENT_GRADED:['academic','support'],
 TEACHER_LEAVE_REQUESTED:['teacher'],TEACHER_LEAVE_APPROVED:['teacher','timetable'],
 COVERAGE_PROPOSED:['teacher','timetable','resource'],COVERAGE_REPLANNED:['teacher','timetable','monitor'],
 TIMETABLE_CONFLICT:['teacher','timetable','monitor'],TIMETABLE_CHANGED:['timetable','communication','monitor'],SUBSTITUTE_ACKNOWLEDGED:['monitor'],CLASS_VERIFIED:['monitor'],
 SUPPORT_REFERRED:['support','communication'],SUPPORT_APPROVE:['support','communication'],SUPPORT_COMPLETE_TASK:['support'],SUPPORT_CLOSE:['support'],
 FINANCE_REVIEW:['finance'],RESOURCE_REVIEW:['resource'],COMMUNICATION_APPROVED:['communication'],COMMUNICATION_REJECTED:['communication']
};
export function eventRoute(type:string):Agent[]{return routes[type]??[];}
export const isCoverageProposal=(type:string)=>type==='COVERAGE_PROPOSED'||type==='COVERAGE_REPLANNED';
export type Approval={kind:'coverage'|'support'|'communication';entity:string;version?:number;status:'pending'|'approved'|'rejected'|'superseded';summary:string};
export function approvalFor(event:Event,state:State):Approval|null {
 const coverage=state.cases.find(c=>c.id===event.entity);
 const support=state.support.find(c=>c.id===event.entity);
 if(isCoverageProposal(event.type)&&coverage?.plan){
  const version=event.coverageVersion??coverage.plan.version;
  const status=version!==coverage.plan.version?'superseded':coverage.plan.approved?'approved':'pending';
  return {kind:'coverage',entity:coverage.id,version,status,summary:'Coverage plan v'+version+' · open Coverage Cases to see the current plan.'};
 }
 if(event.type==='SUPPORT_REFERRED'&&support)
 return {kind:'support',entity:support.id,status:support.status==='review'?'pending':'approved',summary:'Review the evidence and approve the intervention in Student Support.'};
 if(event.type==='SUPPORT_APPROVE'&&support)
 return {kind:'communication',entity:support.id,status:'pending',summary:'Preview the approved case’s family message and approve or reject simulated dispatch.'};
 return null;
}
export function makeTools(snapshot:()=>State, communicationStatus:(entity:string)=>string) {
 return (agent:Agent,tool:Tool,event:Event):Evidence=>{
  if(!(agents[agent].tools as readonly string[]).includes(tool))throw Error('Tool outside agent allowlist.');
  const state=snapshot();
  const d=state.school!;
  const parentStudent=event.role==='parent'&&event.type==='ASSIGNMENT_SUBMITTED'&&event.subjectIds?.length===1?event.subjectIds[0]:undefined;
  const visible=view(d,event.role,parentStudent);
  const caseRecord=state.cases.find(c=>c.id===event.entity);
  const item=state.support.find(c=>c.id===event.entity);
  const periods=caseRecord?.periods??timetable;
  const plan=event.coverageVersion===undefined||caseRecord?.plan?.version===event.coverageVersion
   ?caseRecord?.plan:caseRecord?.history.find(p=>p.version===event.coverageVersion);
  const rows=plan?.rows??[];
  const scopedIds=new Set(visible.students.map(s=>s.id));
  const affected=new Set((event.subjectIds??[]).filter(id=>scopedIds.has(id)));
  if(event.type.startsWith('SUPPORT_')&&item&&scopedIds.has(item.student))affected.add(item.student);
  const requireStaff=()=>{
   const teacherCoverage=event.role==='teacher'&&['COVERAGE_REPLANNED','SUBSTITUTE_ACKNOWLEDGED','CLASS_VERIFIED'].includes(event.type);
   if(!staff(event.role)&&!teacherCoverage)throw Error('School operations scope required.');
  };
  switch(tool){
   case 'event_scope':return {summary:'Observed '+event.type.replaceAll('_',' ').toLowerCase()+'.',facts:{event:event.type,source:'synthetic demo school records'}};
   case 'attendance_summary':{
    const recorded=visible.attendance.filter(a=>affected.has(a.student)&&a.date>=schoolDate(-14));
    const absent=recorded.filter(a=>a.status==='Absent').length;
    return {summary:recorded.length+' scoped attendance entries include '+absent+' absences.',facts:{records:recorded.length,absent}};
   }
   case 'eligible_substitutes':{
    const request=visible.requests.find(r=>r.id===event.entity);
    if(!caseRecord)return {summary:request?'A recorded leave request is '+request.status+'.':'No coverage case is linked to this event.',facts:{leaveStatus:request?.status??null}};
    requireStaff();
    const count=rows.map(row=>{
     const period=periods.find(p=>p.id===row.period);
     return period?candidates(period,rows.filter(r=>r.period!==row.period),caseRecord.excluded[row.period]??[],caseRecord.unavailable??leave,periods).length:0;
    });
    return {summary:rows.length+' period assignments checked against eligibility and workload.',facts:{eligibleCounts:count}};
   }
   case 'timetable_check':{
    requireStaff();
    const occupied=new Set<string>();
    let conflicts=0, incompatible=0;
    for(const row of rows){
     const p=periods.find(p=>p.id===row.period);if(!p||!row.teacher)continue;
     const key=p.slot+':'+row.teacher;
     if(occupied.has(key))conflicts++;
     occupied.add(key);
     if(caseRecord&&!candidates(p,rows.filter(r=>r.period!==row.period),caseRecord.excluded[row.period]??[],caseRecord.unavailable??leave,periods).some(person=>person.id===row.teacher))incompatible++;
    }
    return {summary:rows.length+' planned periods checked; '+conflicts+' same-slot teacher conflicts and '+incompatible+' constraint exceptions.',facts:{periods:rows.length,conflicts,incompatible,version:plan?.version??null}};
   }
   case 'academic_summary':{
    const marks=visible.marks.filter(m=>affected.has(m.student));
    const assignments=visible.assignments.filter(a=>a.id===event.entity);
    return {summary:marks.length+' relevant mark records and '+assignments.length+' linked assignments.',facts:{marks:marks.length,assignments:assignments.length,avg:marks.length?Math.round(marks.reduce((sum,m)=>sum+m.score,0)/marks.length):null}};
   }
   case 'support_evidence':{
    const relevant=d.signals.filter(s=>affected.has(s.student));
    const counts={attendance:relevant.filter(s=>s.kind==='attendance').length,academic:relevant.filter(s=>s.kind==='academic').length};
    return {summary:counts.attendance+' attendance and '+counts.academic+' academic review signals are supported by scoped records.',facts:{...counts,caseStatus:item&&affected.has(item.student)?item.status:null}};
   }
   case 'communication_status':{
    requireStaff();
    const outcome=communicationStatus(event.entity);
    const available=Boolean(item?.draft||rows.some(r=>r.notice));
    return {summary:outcome!=='none'?'Dispatch review: '+outcome+'.':available?'A recorded message is available for review. No external delivery was confirmed.':'No recorded message is linked.',facts:{recordedMessage:available,dispatch:outcome,externalProvider:false}};
   }
   case 'finance_inventory':{
    requireStaff();
    return {summary:'No finance ledger is connected to this school workspace.',facts:{ledgerAvailable:false}};
   }
   case 'room_usage':{
    requireStaff();
    const roomKeys=periods.map(p=>p.slot+':'+p.room);
    const overlaps=roomKeys.length-new Set(roomKeys).size;
    return {summary:periods.length+' scheduled room uses checked; '+overlaps+' overlapping room slots.',facts:{rooms:new Set(periods.map(p=>p.room)).size,overlaps,inventoryAvailable:false}};
   }
   case 'coverage_progress':case 'verification_state':{
    requireStaff();
    const count=(status:string)=>rows.filter(r=>r.status===status).length;
    const prior=caseRecord?.history.find(p=>p.version===(plan?.version??0)-1);
    const changed=prior?rows.filter(r=>prior.rows.find(p=>p.period===r.period)?.teacher!==r.teacher).length:0;
    return {summary:count('covered')+' verified, '+count('accepted')+' acknowledged, '+count('escalated')+' escalated. '+changed+' assignments changed from the prior plan.',facts:{verified:count('covered'),acknowledged:count('accepted'),awaiting:count('awaiting'),escalated:count('escalated'),changed,version:plan?.version??null}};
   }
  }
 };
}
