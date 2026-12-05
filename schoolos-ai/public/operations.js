import {reviewDialog} from '/review-dialog.js';
const base='/staff/api/ops/';
const e=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const btn=(name,attrs='',kind='quiet')=>'<button type="button" class="btn '+kind+'" '+attrs+'>'+name+'</button>';
const val=(name,value)=>'<input type="hidden" name="'+name+'" value="'+e(value)+'">';
const fld=(label,name,type='text',value='',extra='')=>'<label>'+e(label)+'<input name="'+name+'" type="'+type+'" value="'+e(value)+'" '+extra+'></label>';
const select=(label,name,options,selected='',extra='')=>'<label>'+e(label)+'<select name="'+name+'" '+extra+'>'+options.map(([id,name])=>'<option value="'+e(id)+'" '+(id===selected?'selected':'')+'>'+e(name)+'</option>').join('')+'</select></label>';
const area=(label,name,value='',required=false)=>'<label>'+e(label)+'<textarea name="'+name+'" '+(required?'required':'')+'>'+e(value)+'</textarea></label>';
const pane=(title,inner)=>'<section class="hub-box"><h2>'+e(title)+'</h2>'+inner+'</section>';
const form=(route,inner,label)=>'<form data-op-form="'+route+'">'+inner+'<button class="btn primary">'+label+'</button></form>';
const line=(a,b,c)=>'<div class="ops-row"><div><strong>'+e(a)+'</strong><p>'+e(b)+'</p></div>'+(c||'')+'</div>';
const none=message=>'<p class="ops-empty">'+e(message)+'</p>';
async function api(path,body){
 const res=await fetch(base+path,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
 const data=await res.json();
 if(!res.ok)throw Error(data.error);
 return data;
}
const files=(id,preview=false)=>base+'file?id='+encodeURIComponent(id)+(preview?'&preview=1':'');
const fileLink=id=>id?'<a href="'+files(id,true)+'" target="_blank" rel="noopener">Open original file</a>':'';
const readAttachment=file=>new Promise((resolve,reject)=>{
 if(!file?.size)return resolve(undefined);
 if(file.size>5*1024*1024)return reject(Error('Attachments are limited to 5 MB.'));
 const reader=new FileReader();
 reader.onload=()=>resolve({name:file.name,data:String(reader.result).split(',')[1]});
 reader.onerror=()=>reject(Error('Could not read the attachment.'));
 reader.readAsDataURL(file);
});
export function mountOperations(root,feedback,start='dashboard',sourceAttachment=''){
 let w=null,page=start,selectedStudent='',classFilter='',changeFilter='today',gradingOnly=false,date='',attendancePeriod='',attendanceStudent='',close=false,busy=false,edit=null,loop=null,invite='',connection=true;
 let assistantReply=null,assistantText='';
 let chatOpen=false,profileTab='overview',submissionFilter='all';
 let rosterQuery='',classOpened='';
 const dismissedTasks=new Set();
 const own=()=>w?.role==='teacher', main=()=>root.querySelector('.ops-view');
 const teacherSections=[['dashboard','Home'],['classes','My Classes'],['students','My Students'],['assignments','Academic Work'],['personal','My Personal Space'],['timetable','Schedule'],['communication','Communication'],['leave','Documents & Requests']];
 const teacherGroups=[[['assignments','Assignments'],['attendance','Attendance'],['progress','Academic progress']],[['timetable','Timetable'],['changes','Schedule changes'],['offers','Substitution requests']],[['leave','Leave letters'],['profile','My profile']]];
 const tabs=()=>own()?teacherSections:[['dashboard','Operations overview'],['workflows','Workflow Activity'],['tasks','Staff tasks'],['leave','Leave inbox'],['offers','Substitution coordination'],['timetable','Timetable'],['notifications','Notifications'],['profile','Link accounts']];
 const capDay=(d)=>d?String(d)[0].toUpperCase()+String(d).slice(1):'';
const slots=(rows)=>rows.map(p=>[p.identifier,capDay(p.day)+' '+p.start+' · '+p.class+p.section+' · '+p.subject]);
 const pupils=()=>[['','Choose a student'],...w.students.map(s=>[s.identifier,s.name+' · '+s.class+s.section])];
 const classes=()=>[...new Set(w.classes.map(p=>p.class+p.section))];
 const periodFields=(selected='')=>'<div class="hub-fields">'+val('date',w.date)+select('Period','period',[['','Choose a period'],...slots(w.timetable)],selected,'required')+'</div>';
 const status=s=>'<span class="hub-status">'+e(s)+'</span>';
 const ungraded=a=>a.status==='published'?a.recipients.filter(r=>r.submitted&&r.score==null):[];
 const late=(a,r)=>Date.parse(r.submitted||new Date().toISOString())>Date.parse(a.due);
 const submissionState=(a,r)=>[r.score!=null?'Graded':r.submitted?'Submitted':r.accepted?'Accepted · awaiting submission':'Awaiting submission',(a.status==='published'&&late(a,r))?(r.submitted?'Submitted late':'Overdue'):''].filter(Boolean).join(' · ');
 const visibleRecipients=a=>gradingOnly?ungraded(a):a.recipients.filter(r=>({
  all:true, awaiting:!r.submitted, submitted:Boolean(r.submitted), late:a.status==='published'&&late(a,r), grading:r.submitted&&r.score==null
 })[submissionFilter]);
 const dateForm=()=>form('date',fld('School date','date','date',date||w.date,'required'),'Show date');
 const schedules=(entries)=>entries.length?entries.map(p=>line(p.subject+' · '+p.class+p.section,capDay(p.day)+' '+p.start+'–'+p.end+(p.room?' · '+p.room:'')+(p.teacher?' · '+(w.teachers.find(t=>t.identifier===p.teacher)?.name??p.teacher):''),p.override?status('Temporary change'):'')).join(''):none('No applicable timetable periods.');
 function sharedResponsibilities(){
  const activities=w.assignments.filter(x=>x.status==='published'&&x.recipients.length>=2);
  const create=activities.length?form('group-task',val('action','create')+select('Activity','assignment',activities.map(x=>[x.id,x.title+' · '+x.recipients.map(r=>r.student).join(', ')]))+fld('Shared responsibility (ungraded)','title','text','','required')+fld('Participant student IDs, separated by commas','members','text','','required')+fld('Initial owner ID','owner','text','','required'),'Assign group responsibility'):'';
  const rows=w.groupTasks.map(g=>line(g.title,g.activity+' · Owner '+g.owner,g.files.map(f=>fileLink(f.file)).join(' ')+g.offers.map(o=>line(o.sender+' → '+o.recipient,o.reason+' · '+o.status,o.status==='accepted'?['approve','reject'].map(action=>form('group-task',val('id',o.id)+val('task',g.id)+val('action',action),action==='approve'?'Approve handover':'Reject handover')).join(''):'')).join('')+(g.reports?.length?g.reports.map(r=>'<p class="ops-note"><strong>Report:</strong> '+e(r.reason)+' ('+e(r.status)+')</p>').join(''):''))).join('');
  return create||rows?pane('Shared responsibilities',create+rows):'';
 }
 function learningResources(){
  if(!w.weekly.length)return '';
  const publish=form('publish-resource',select('Class and subject','period',w.weekly.map(p=>[p.identifier,p.class+' '+p.section+' · '+p.subject+' · '+p.day+' '+p.start]))+select('Type','kind',['Syllabus','Covered topic','Upcoming topic','Lesson material'].map(v=>[v,v]))+fld('Title','title','text','','required')+area('Student-facing material','description','')+'<label>Document<input name="file" type="file"></label>','Publish to class');
  return pane('Learning resources',publish+w.resources.map(r=>line(r.title,r.kind+' · '+r.subject,fileLink(r.file))).join(''));
 }
 function academicCalendar(){
  const types=['Examination','Project milestone','Seminar','Practical','Remedial session','Presentation'];
  const timeFields=r=>fld('Date','date','date',r.date,'required')+fld('Start','start','time',r.start,'required')+fld('End','end','time',r.end,'required')+fld('Room','room','text',r.room);
  const create=w.weekly.length?form('academic-calendar',select('Class and subject','period',w.weekly.map(p=>[p.identifier,p.class+' '+p.section+' · '+p.subject+' · '+p.day+' '+p.start]))+select('Activity','kind',types.map(v=>[v,v]))+fld('Title','title','text','','required')+area('Instructions or examination scope','details','')+timeFields({date:w.date}),'Publish activity'):'';
  return pane('Academic calendar',create+w.academicCalendar.map(r=>line(r.title,r.kind+' · '+r.date+' '+r.start+' · '+r.status,r.status==='published'?'<details><summary>Change schedule</summary>'+form('academic-calendar',val('id',r.id)+timeFields(r),'Reschedule')+form('academic-calendar',val('id',r.id)+val('action','cancel'),'Cancel activity')+'</details>':'')).join(''));
 }
 function consultations(){
  const open=form('consultation',val('action','publish')+fld('Date','date','date',w.date,'required')+fld('Start','start','time','','required')+fld('End','end','time','','required'),'Publish consultation time');
  const list=w.consultations.map(c=>{
   const actions=c.status==='requested'?['confirm','decline']:c.status==='confirmed'?['complete','cancel']:c.status==='open'?['cancel']:[];
   const alt=c.status==='requested'?'<details><summary>Propose alternative time</summary>'+form('consultation',val('id',c.id)+val('action','propose-alternative')+fld('Date','date','date',c.date,'required')+fld('Start','start','time',c.start,'required')+fld('End','end','time',c.end,'required'),'Propose time')+'</details>':'';
   return line(c.date+' · '+c.start+'–'+c.end,c.status+(c.student?' · '+c.student+' · '+c.reason:'')+(c.subject?' · '+c.subject:''),fileLink(c.attachment)+actions.map(a=>form('consultation',val('id',c.id)+val('action',a),a[0].toUpperCase()+a.slice(1))).join('')+alt);
  }).join('');
  return pane('Academic consultations',open+list);
 }
 function notifications(){
  const reviews=(w.attendanceReviews??[]).map(row=>line(row.name+' · '+row.subject,row.evidence.map(record=>record.date+' at '+record.time).join(' · '))).join('');
  const questions=(w.academicQuestions??[]).map(q=>line(q.title,q.question+(q.follow_up?' · Follow-up: '+q.follow_up:''),fileLink(q.attachment)+(q.answered?e(q.reply):form('answer-question',val('id',q.id)+area('Response','reply','',true),'Reply to student')))).join('');
  const corrected=(w.resubmissions??[]).map(r=>line(r.title+' · '+r.student,r.reason,r.status==='requested'?['approve','decline'].map(action=>form('review-resubmission',val('id',r.id)+val('action',action),action==='approve'?'Allow corrected work':'Decline')).join(''):e(r.status))).join('');
  const extensions=(w.extensions??[]).map(r=>line(r.title+' · '+r.student,r.reason+' · '+new Date(r.proposed).toLocaleString(),r.status==='requested'?['approve','decline'].map(action=>form('review-extension',val('id',r.id)+val('action',action),action==='approve'?'Approve extension':'Decline')).join(''):e(r.status))).join('');
  const requests=(w.studentRequests??[]).map(r=>line(r.name+' · '+r.kind,r.reference+' · '+r.message,fileLink(r.attachment)+(r.resolved?e(r.reply+' ('+(r.status||'completed')+')'):form('resolve-student-request',val('id',r.id)+select('Decision','status',[['completed','Completed'],['accepted','Accepted'],['rejected','Rejected'],['requires-clarification','Requires clarification']])+area('Response','reply','',true),'Resolve request')))).join('');
  return (corrected?pane('Corrected work requests',corrected):'')+(extensions?pane('Extension requests',extensions):'')+(own()?sharedResponsibilities()+learningResources():'')+(requests?pane('Student record requests',requests):'')+(questions?pane('Student questions',questions):'')+(reviews?pane('Attendance reviews',reviews+btn('Plan catch-up work','data-chat-open','secondary')):'')+noticeList();
 }
 function noticeList(){
  return pane('Notifications',w.notices.length?w.notices.map(n=>line(n.body,n.kind+' · '+n.created.slice(0,16).replace('T',' '),n.seen?status('Read'):btn('Mark read','data-op-notice="'+e(n.id)+'"'))).join(''):none('No operational notifications.'));
 }
 function taskButtons(task){
  return !task.accepted&&task.incoming?btn('Accept task','data-task-accept="'+e(task.id)+'"','primary'):'';
 }
 function staffTaskView(){
  const teachers=w.taskTeachers??[];
  const options=teachers.map(t=>[t.identifier,t.name+(t.department?' · '+t.department:'')]);
  const rows=(w.staffTasks??[]).map(t=>'<article class="hub-block"><h3>'+e(t.title)+'</h3><p>'+e((t.incoming?'From '+t.sender_name:'Assigned to '+t.recipient_name+' by '+t.sender_name)+(t.due?' · Due '+t.due:''))+'</p><p class="ops-note">'+e(t.details)+'</p>'+status(t.accepted?'Accepted':t.seen?'Opened':'Delivered to inbox')+taskButtons(t)+'</article>').join('');
  return ((!own()||w.departmentLead)?pane('Assign a staff task',teachers.length?form('staff-task',val('action','assign')+select('Teacher','teacher',options)+fld('Task title','title','text','','required')+area('Instructions','details','',true)+fld('Due date','due','date'),'Assign task'):none('No linked teachers are available in your assignment scope.')):'')+
   (!own()?pane('Department leads',teachers.some(t=>t.department)?form('staff-task',val('action','lead')+select('Teacher with a department','teacher',teachers.filter(t=>t.department).map(t=>[t.identifier,t.name+' · '+t.department+(t.lead_department?' · HOD':'')]))+select('Permission','enabled',[['true','Grant department task assignment'],['false','Revoke department task assignment']]),'Save permission'):none('Link a teacher with an imported department to grant HOD access.')):'')+
   pane('Task history',rows||none('No staff tasks yet.'));
 }
 function showTaskPopup(){
  const task=(w.staffTasks??[]).find(t=>t.incoming&&!t.accepted&&!dismissedTasks.has(t.id));
  if(!task)return;
  root.insertAdjacentHTML('beforeend','<aside class="classweave-task-pop" aria-label="New staff task"><p>New task from '+e(task.sender_name)+'</p><h2>'+e(task.title)+'</h2><p class="ops-note">'+e(task.details)+'</p>'+
   (task.due?'<p>Due '+e(task.due)+'</p>':'')+'<div class="hub-inline">'+taskButtons(task)+btn('Review later','data-task-later="'+e(task.id)+'"','secondary')+'</div></aside>');
  if(!task.seen)api('staff-task',{action:'seen',id:task.id}).catch(()=>{});
 }
 function left(){
  return pane(own()?'Submit a leave request':'Incoming teacher leave',own()?(w.teacher?form('leave',val('action','submit')+area('Leave note or context','note')+'<div class="hub-fields">'+fld('First date (if known)','start','date')+fld('Last date (if known)','end','date')+'</div>'+fld('Original leave letter','file','file','', 'accept=".pdf,.doc,.docx,.png,.jpg,.jpeg,.tif,.tiff,.txt"')+fld('Authorized conversation attachment ID (optional)','staffAttachment','text',sourceAttachment),'Submit to principal'):none('Your principal must link your staff account to an imported teacher before you can submit leave.')):'')+
   pane('Request history',w.requests.length?w.requests.map(r=>{
    const editable=['awaiting-approval','awaiting-extraction','requires-clarification'].includes(r.status);
    const extraction=r.extracted?JSON.parse(r.extracted):null;
    return '<article class="hub-block"><h3>'+e(r.teacher_name)+'</h3><p>'+e([r.start,r.end].filter(Boolean).join(' to ')||'Dates not yet confirmed')+' · '+e(r.status)+'</p><p>'+e(r.note)+'</p>'+fileLink(r.file)+(!own()?btn('Message teacher','data-message-teacher="'+e(r.member)+'"'):'')+
     (extraction?'<details><summary>'+e(extraction.source||'External extraction')+'</summary><p>'+e(extraction.summary)+(extraction.start?' · '+e(extraction.start)+' to '+e(extraction.end):'')+'</p></details>':'')+(r.reason?'<p>Review note: '+e(r.reason)+'</p>':'')+
     (!own()&&editable&&r.file&&!extraction?btn('Extract letter text','data-op-extract="'+e(r.id)+'"'):'')+(!own()?'<details><summary>Recurring timetable</summary>'+schedules(w.regular.filter(p=>p.teacher===r.teacher))+'</details>':'')+
     (!editable?'':own()?form('leave',val('id',r.id)+select('Request action','action',[['clarify','Provide dates'],['withdraw','Withdraw request']])+fld('First date','start','date',r.start)+fld('Last date','end','date',r.end),'Update request'):
      form('leave',val('id',r.id)+select('Review decision','action',[['approve','Approve leave'],['request-clarification','Request clarification'],['reject','Reject leave']])+fld('First date','start','date',r.start||extraction?.start)+fld('Last date','end','date',r.end||extraction?.end)+fld('Review note','reason'),'Save decision'))+'</article>';
   }).join(''):none('No leave requests yet.'));
 }
 function offers(){
  if(own())return pane('Substitution requests',w.offers.length?w.offers.map(o=>'<article class="hub-block"><h3>'+e(o.slot?.subject||'Substitution')+' · '+e((o.slot?.class??'')+(o.slot?.section??''))+'</h3><p>'+e(o.date)+' · '+e(o.slot?.start)+'–'+e(o.slot?.end)+' · '+e(o.slot?.room)+'</p><p>'+e(o.reason)+' '+e(o.slot?.lesson)+'</p><p>Deadline '+e(o.deadline)+' · '+e(o.status)+'</p>'+
    (o.status==='active'&&Date.parse(o.deadline)>Date.now()?form('offer',val('id',o.id)+select('Response','action',[['accept','Accept'],['decline','Decline']])+fld('Decline reason (optional)','reason'),'Submit response'):'')+'</article>').join(''):none('No substitution requests addressed to you.'));
  const leaves=w.requests.filter(r=>r.status==='approved');
  return pane('Manual resolution',leaves.length?form('propose',select('Approved leave','leave',leaves.map(r=>[r.id,r.teacher_name+' · '+r.start+' to '+r.end]))+fld('Date','date','date',w.date,'required')+select('Affected period','period',slots(w.regular))+
    select('Candidate teachers','candidates',w.teachers.filter(t=>t.member).map(t=>[t.identifier,t.name]),'','multiple')+select('Offer strategy','strategy',[['simultaneous','Send together'],['sequential','Send in order'],['single','One candidate']])+fld('Respond within (minutes)','minutes','number',60,'min="1" max="10080" required')+
    fld('Lesson handoff','lesson')+'<label class="hub-check"><input type="checkbox" name="cancelled"> Cancel period instead of assigning coverage</label>','Stage manual proposal'):none('Approve teacher leave before staging a timetable proposal.'))+
    pane('Substitution proposals',w.proposals.length?w.proposals.map(p=>'<article class="hub-block"><h3>'+e(p.period)+' · '+e(p.date)+'</h3><p>'+e(p.origin)+' · '+e(p.status)+' · '+e(p.strategy)+'</p><p>'+e(p.candidates.map(c=>c.teacher+(c.reason?' ('+c.reason+')':'')).join(', '))+'</p><p>'+e(p.offers.map(o=>o.teacher+': '+o.status).join(' · '))+'</p>'+
    (['pending','reserved','offering'].includes(p.status)?form('proposal-action',val('id',p.id)+select('Principal action','action',p.status==='pending'?[['approve','Approve proposal / issue offers'],['reject','Reject']]:p.status==='reserved'?[['finalize','Confirm timetable change'],['withdraw','Withdraw']]:[['withdraw','Withdraw offers']]),'Apply decision'):'')+'</article>').join(''):none('No external or manual proposals.'));
 }
 function assignment(){
  if(!w.teacher)return pane('Assignments',none('Link an imported teacher account first.'));
  const a=w.assignments.find(x=>x.id===edit);
  const selectedPeriod=a?w.weekly.find(p=>p.class===a.class&&p.section===a.section&&p.subject===a.subject)?.identifier:w.weekly[0]?.identifier;
  const slot=w.weekly.find(p=>p.identifier===selectedPeriod);
  const audience=w.students.filter(s=>s.class===slot?.class&&s.section===slot?.section);
  const fill='<div class="hub-fields">'+select('Class and subject','period',slots(w.weekly),a?w.weekly.find(p=>p.class===a.class&&p.section===a.section&&p.subject===a.subject)?.identifier:'')+fld('Title','title','text',a?.title,'required')+fld('Deadline','due','datetime-local',a?new Date(new Date(a.due).getTime()-new Date(a.due).getTimezoneOffset()*60000).toISOString().slice(0,16):'','required')+fld('Maximum marks','maximum','number',a?.maximum??100,'min="1" max="1000" required')+'</div>';
  return '<div class="teacher-split teacher-academic">'+pane(a?'Edit assignment':'Create assignment',w.weekly.length?form('assignment',val('id',a?.id??'')+fill.replace('name="period"','name="period" data-assignment-period')+area('Instructions','instructions',a?.instructions,true)+fld('Attach a document','file','file')+
   (a?.status==='published'?'':select('Assign to','audience',[['class','Whole class'],['selected','Selected students']],a?.targets?'selected':'class')+'<fieldset data-student-targets '+(a?.targets?'':'hidden disabled')+'><legend>Select students</legend>'+audience.map(s=>'<label class="hub-check"><input type="checkbox" name="students" value="'+e(s.identifier)+'" '+(a?.targets?.includes(s.identifier)?'checked':'')+'>'+e(s.name)+'</label>').join('')+'</fieldset>')+
   select('Publication','action',[['draft','Save draft'],['publish','Publish to assigned class']],a?.status==='published'?'publish':'draft'),'Save assignment'):none('No assigned timetable periods.'))+
   pane(gradingOnly?'Needs grading':'Assignments and submissions',(gradingOnly?btn('Show all assignments','data-op-page="assignments"'):select('Show recipients','submissionFilter',[['all','Everyone'],['awaiting','Awaiting submission'],['submitted','Submitted'],['late','Late or overdue'],['grading','Needs grading']],submissionFilter))+(w.assignments.filter(a=>!gradingOnly||ungraded(a).length).map(a=>'<article class="hub-block"><h3>'+e(a.title)+'</h3><p>'+e(a.class+a.section)+' · '+e(a.subject)+' · '+e(a.status)+' · '+a.recipients.filter(r=>r.submitted).length+' of '+a.recipients.length+' submitted</p>'+
   (a.status==='published'&&a.recipients.length&&a.recipients.every(r=>r.submitted)?'<p class="hub-status">All assigned students have submitted</p>':'')+fileLink(a.attachment)+
   (a.status!=='cancelled'?btn('Edit','data-op-edit="'+e(a.id)+'"')+btn('Cancel assignment','data-op-cancel="'+e(a.id)+'"'):'')+
   (visibleRecipients(a).map(r=>'<details><summary>'+e(w.students.find(s=>s.identifier===r.student)?.name??r.student)+' · '+e(submissionState(a,r))+'</summary>'+
    (r.submitted?'<p>'+e(r.body)+'</p>'+fileLink(r.answerFile)+form('assignment',val('id',a.id)+val('student',r.student)+val('action','grade')+fld('Marks','score','number',r.score,'required min="0" max="'+a.maximum+'"')+area('Feedback','feedback',r.feedback),'Save marks'):'')+'</details>').join('')||none('No recipients match this view.'))+'</article>').join('')||none(gradingOnly?'You’re caught up on grading.':'No assignments created.')))+' </div>';
 }

 function personal(){
  const item=w.personal.find(row=>row.id===edit);
  const fields=val('id',item?.id??'')+val('action','save')+
   (item?val('kind',item.kind):select('Item type','kind',[['task','Task'],['note','Note']]))+
   fld('Title','title','text',item?.title,'required maxlength="150"')+area('Details','details',item?.details)+
   (item?.kind==='note'?'':'<fieldset data-task-fields>'+fld('Deadline','due','date',item?.due)+fld('Estimated minutes','minutes','number',item?.minutes,'min="1" max="10080"')+'</fieldset>');
  const open=w.personal.filter(row=>row.status==='open'&&row.kind==='task');
  const estimated=open.filter(row=>row.minutes!==null);
  return '<div class="teacher-split"><div>'+pane('Private planning','<p>Only you can see these tasks and notes.</p>'+form('personal-item',fields,item?'Save changes':'Add item'))+
   pane('Open workload',line(open.length+' open tasks',estimated.reduce((sum,row)=>sum+row.minutes,0)+' estimated minutes · '+(open.length-estimated.length)+' without estimates'))+'</div>'+
   pane('Tasks and notes',w.personal.map(row=>'<article class="hub-block"><h3>'+e(row.title)+'</h3><p>'+e([row.kind,row.status,row.due,row.minutes&&row.minutes+' min'].filter(Boolean).join(' · '))+'</p><p class="ops-note">'+e(row.details)+'</p>'+btn('Edit','data-op-edit="'+e(row.id)+'"')+
    form('personal-item',val('id',row.id)+val('action','status')+select('State','status',[['open','Open'],['complete','Complete'],['archived','Archive']],row.status),'Update state')+'</article>').join('')||none('Add a task or note to start planning.'))+'</div>';
 }
 function commitmentList(rows){
  return [...new Map(rows.map(row=>[row.id,row])).values()].map(row=>line(row.title,row.subject+' · Due '+new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short',timeZone:w.timezone}).format(new Date(row.due)))).join('')||none('No published assignment deadlines.');
 }
 function teacherHome(){
  const heading=new Intl.DateTimeFormat(undefined,{dateStyle:'full',timeZone:w.timezone}).format(new Date(w.today+'T12:00:00Z'));
  const due=w.coordination.flatMap(c=>c.commitments).filter(row=>new Date(row.due).getTime()>=Date.now()).sort((a,b)=>a.due.localeCompare(b.due));
  const upcoming=[...new Map(due.map(row=>[row.id,row])).values()].slice(0,4);
  const grades=w.assignments.reduce((total,a)=>total+ungraded(a).length,0);
  const offers=w.offers.filter(o=>o.status==='active'&&Date.parse(o.deadline)>Date.now()).length;
  const unseen=w.notices.filter(n=>!n.seen).length;
  const tasks=w.personal.filter(t=>t.kind==='task'&&t.status==='open'&&t.due&&t.due<=w.today).length;
  return '<section class="teacher-intro"><p class="teacher-date">'+e(heading)+'</p><h2>'+e(w.teacher?w.teacher.name:'Your teaching workspace')+'</h2>'+
   (w.teacher&&w.teacher.department?'<p>'+e(w.teacher.department)+'</p>':w.teacher?'':none('Ask your principal to link your staff account to your teacher record.'))+
   '<div class="teacher-quick">'+btn('Take attendance','data-op-page="attendance"','primary')+btn('Create assignment','data-op-page="assignments"','secondary')+btn('Add personal task','data-op-page="personal"','secondary')+'</div></section>'+
   '<div class="teacher-day">'+pane(w.date===w.today?'Today’s classes':'Classes for '+w.date,schedules(w.timetable)+btn('Open schedule','data-op-page="timetable"','secondary'))+
   pane('Needs attention',(grades?line('Submissions to grade',grades+' awaiting marks',btn('Review submissions','data-op-grading','secondary')):'')+
    (offers?line('Substitution offers',offers+' awaiting your response',btn('Review offers','data-op-page="offers"','secondary')):'')+
    (tasks?line('Personal tasks',tasks+' due today or earlier',btn('Review tasks','data-op-page="personal"','secondary')):'')+
    (unseen?line('Unread updates',unseen+' in your inbox',btn('Open inbox','data-op-page="notifications"','secondary')):'')+
    (!grades&&!offers&&!tasks&&!unseen?none('You’re caught up. New actions will appear here.'):''))+'</div>'+
   pane('Upcoming class deadlines',upcoming.length?commitmentList(upcoming):none('No upcoming published assignment deadlines.'));
 }
 function assistantView(){
  const enabled=w.teacherAssistant?.gemini;
  const plan=assistantReply?.plan;
  const output=plan?.kind==='student-message'?'<article class="hub-block"><h3>Review student message</h3><p>To '+e(plan.recipients.map(row=>row.name).join(', '))+'</p><p class="ops-note">'+e(plan.details)+'</p>'+form('teacher-assist-confirm',val('id',plan.id),'Send to student inboxes')+'</article>':plan?'<article class="hub-block"><h3>'+e(plan.title)+'</h3><p>'+e(plan.className+' · '+plan.subject+' · '+plan.maximum+' marks')+'</p><p>Due '+e(new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short',timeZone:w.timezone}).format(new Date(plan.due)))+'</p><p class="ops-note">'+e(plan.details)+'</p>'+
   (plan.recipients?'<h4>Students who met the attendance threshold</h4><ul>'+plan.recipients.map(row=>'<li>'+e(row.name+' · '+row.missed+' missed '+(row.missed===1?'period':'periods')+' · '+row.records.map(record=>record.date).join(', '))+'</li>').join('')+'</ul>':'')+
   (plan.followUp?'<p>Private follow-up due '+e(plan.followUp)+'</p>':'')+
   form('teacher-assist-confirm',val('id',plan.id),'Confirm and publish')+'</article>':e(assistantReply?.message||assistantReply?.question||'');
  const eligible=[...new Map(w.weekly.map(period=>[JSON.stringify([period.class,period.section,period.subject]),period])).values()];
  const catchUp=eligible.length?'<details data-catch-up '+(assistantReply?.workflow==='catch-up'?'open':'')+'><summary>Plan catch-up work from attendance</summary><p>Find students with recorded absences, review the recipients, and publish one assignment. Add a private follow-up if needed.</p>'+
   form('teacher-catch-up',select('Class and subject','period',eligible.map(p=>[p.identifier,p.class+' '+p.section+' · '+p.subject]))+
   '<div class="hub-fields">'+fld('From','from','date',addDays(w.today,-6),'required')+fld('Through','to','date',w.today,'required')+
   fld('Minimum missed periods','minimum','number',2,'min="1" max="30" required')+'</div>'+
   fld('Assignment title','title','text','','required')+area('Assignment instructions','details','',true)+
   '<div class="hub-fields">'+fld('Deadline','due','datetime-local','','required')+fld('Maximum marks','maximum','number',10,'min="1" max="1000" required')+
   fld('Private follow-up date (optional)','followUp','date')+'</div>','Find students and prepare assignment')+'</details>':'';
  return pane('Teacher assistant',
   '<p>'+ (enabled?'Open a section, add private work, or prepare an assignment. Use the student message command for school inboxes.':'Try “Show my schedule”, “Show my students”, “Add a task: Prepare Friday’s lesson”, or “Message Class 8 A: Bring your textbook”.')+'</p>'+
   form('teacher-assist',area('What would you like to do?','request',assistantText,true),'Run request')+
   catchUp+'<div role="status" class="teacher-assistant-result">'+output+'</div>');
 }
 function addDays(value,offset){
  const day=new Date(value+'T12:00:00Z');
  day.setUTCDate(day.getUTCDate()+offset);
  return day.toISOString().slice(0,10);
 }
 const weekday=value=>new Intl.DateTimeFormat('en',{weekday:'long',timeZone:'UTC'}).format(new Date(value+'T12:00:00Z'));
 const weekDays=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
 function scheduleView(){
  const dateTitle=new Intl.DateTimeFormat(undefined,{dateStyle:'full',timeZone:'UTC'}).format(new Date(w.date+'T12:00:00Z'));
  const next=Array.from({length:7},(_,index)=>addDays(w.date,index+1)).find(day=>w.weekly.some(period=>period.day===weekday(day).toLowerCase()));
  const periods=w.timetable.map(p=>'<article class="schedule-period"><div class="schedule-time">'+e(p.start)+'<small>'+e(p.end)+'</small></div><div><h3>'+e(p.subject)+'</h3><p>Class '+e(p.class+' '+p.section)+(p.room?' · '+e(p.room):'')+'</p>'+(p.override?status('Schedule change'):'')+'</div>'+
   (w.date<=w.today?btn('Take attendance','data-attendance-period="'+e(p.identifier)+'"','secondary'):'')+'</article>').join('');
  const week=weekDays.map(day=>{
   const lessons=w.weekly.filter(period=>period.day===day.toLowerCase());
   const selected=weekday(w.date)===day;
   return '<section class="schedule-weekday'+(selected?' schedule-current':'')+'"><h3>'+day+'</h3>'+(lessons.map(p=>'<div><strong>'+e(p.subject)+'</strong><p>'+e(p.start+'–'+p.end+' · '+p.class+' '+p.section)+'</p></div>').join('')||none('No classes'))+'</section>';
  }).join('');
  return pane('Daily schedule','<div class="schedule-toolbar"><div><h3>'+e(dateTitle)+'</h3><p>'+w.timetable.length+' '+(w.timetable.length===1?'class':'classes')+' on this date</p></div><div class="hub-inline">'+
   btn('Previous day','data-schedule-date="'+addDays(w.date,-1)+'"','secondary')+btn('Today','data-schedule-date="'+w.today+'"','secondary')+btn('Next day','data-schedule-date="'+addDays(w.date,1)+'"','secondary')+'</div></div>'+
   form('date',fld('Jump to a date','date','date',w.date,'required'),'Go to date')+
   (periods||'<div class="schedule-empty">'+none(w.weekly.length?'No classes on this date.':'No timetable has been assigned to your teacher account.')+(next?btn('Next planned teaching day','data-schedule-date="'+next+'"','secondary'):'')+'</div>'))+
   pane('Weekly timetable','<p class="ops-empty">Your regular teaching week. Date-specific updates appear in the daily schedule.</p><div class="schedule-week">'+week+'</div>');
 }
 function studentProfile(p){
  const profileTabs=[['overview','Overview'],['work','Assigned Work'],['marks','Marks'],['attendance','Attendance'],['support','Support History']];
  const work=w.assignments.filter(a=>a.status==='published').flatMap(a=>a.recipients.filter(r=>r.student===p.identifier).map(r=>({a,r})));
  const commitments=w.coordination.flatMap(c=>c.commitments).filter(row=>row.student===p.identifier);
  const plans=(w.supportPlans??[]).filter(row=>row.student===p.identifier);
  const attendance=w.registers.filter(row=>row.student===p.identifier);
  const context=val('student',p.identifier);
  let body='';
  if(profileTab==='overview')body=line('Class '+p.class+' '+p.section,work.filter(row=>!row.r.submitted&&late(row.a,row.r)).length+' overdue submissions in your subjects')+
   line('Support plans',plans.filter(plan=>['awaiting-approval','applied','review-due'].includes(plan.status)).length+' active')+
   '<h3>Upcoming deadlines</h3>'+commitmentList(commitments.filter(row=>Date.parse(row.due)>=Date.now()));
  if(profileTab==='work')body=(work.map(({a,r})=>'<details><summary>'+e(a.title+' · '+submissionState(a,r))+'</summary><p>'+e(a.subject+' · Due '+new Date(a.due).toLocaleString())+'</p>'+
    (r.body?'<p class="ops-note">'+e(r.body)+'</p>':'')+(r.feedback?'<p class="ops-note">'+e(r.feedback)+'</p>':'')+
    (r.score!=null?'<p>'+e(r.score+' / '+a.maximum)+'</p>':'')+'</details>').join('')||none('No work assigned in your subjects.'))+
    '<h3>Other class deadlines</h3>'+commitmentList(commitments.filter(row=>!work.some(({a})=>a.id===row.id)));
  if(profileTab==='marks')body=(w.marks.filter(row=>row.student===p.identifier).map(row=>line(row.subject+' · '+row.assessment,row.score+' / '+row.total)).join('')||none('No approved assessment marks for your subjects.'))+
   '<h3>Graded assignments</h3>'+(work.filter(({r})=>r.score!=null).map(({a,r})=>line(a.title,r.score+' / '+a.maximum+(r.feedback?' · '+r.feedback:''))).join('')||none('No graded assignments.'));
  if(profileTab==='attendance')body=line('Period register',attendance.filter(row=>row.status==='absent').length+' absent out of '+attendance.length+' recorded periods')+
   (attendance.map(row=>line(row.date+' · '+(w.weekly.find(period=>period.identifier===row.period)?.subject??row.period),row.status+(row.reason?' · '+row.reason:''))).join('')||none('No period attendance recorded by you.'))+
   '<h3>Imported attendance</h3>'+(w.canonicalAttendance.filter(row=>row.student===p.identifier).map(row=>line(row.date+' · '+row.period,row.status)).join('')||none('No approved imported attendance.'));
  if(profileTab==='support')body=form('student-support',context+val('action','prepare'),'Review performance')+
   plans.map(plan=>{
    const fields=context+val('id',plan.id);
    const overdue=plan.evidence.submissions.some(row=>row.overdue);
    const absence=plan.evidence.attendance.some(row=>row.status==='absent');
    const followUp=overdue?'Review the outstanding work with the student and agree a catch-up deadline.':absence?'Review the missed lessons with the student and agree which material to revisit.':'Review the assessment feedback with the student and agree one next step.';
    return '<article class="hub-block"><h3>'+e(plan.status.replaceAll('-',' '))+'</h3><p>'+e(plan.updated.slice(0,10))+'</p><h4>Recorded evidence</h4>'+
     (plan.evidence.marks.map(row=>line(row.subject+' · '+row.assessment,row.score+' / '+row.total)).join('')||none('No approved assessment marks in your teaching scope.'))+
     (plan.evidence.submissions.filter(row=>row.overdue).map(row=>line(row.title,'No submission recorded by '+new Date(row.due).toLocaleString())).join(''))+
     (plan.evidence.attendance.filter(row=>row.status==='absent').map(row=>line(row.date,'Recorded absent · '+row.period)).join(''))+
     '<p>These records describe what happened. Discuss possible causes with the student before choosing support.</p>'+
     (plan.status==='awaiting-approval'?form('student-support',fields+val('action','approve')+area('Private follow-up plan','details',followUp,true)+
      fld('Review date','reviewDate','date',addDays(w.today,7),'required'),'Approve and add follow-up')+form('student-support',fields+val('action','reject'),'Dismiss plan'):'')+
     (['applied','review-due'].includes(plan.status)?'<p>Private follow-up due '+e(plan.review_date)+'. Reversing archives the original task if it has not been edited.</p>'+form('student-support',fields+val('action','reverse'),'Reverse follow-up'):'')+'</article>';
   }).join('')+'<h3>Teacher observations</h3>'+(w.progress.filter(row=>row.student===p.identifier).map(row=>line(row.date,row.note)).join('')||none('No observations recorded.'));
  return pane(p.name,'<nav class="hub-inline" aria-label="Student profile sections">'+profileTabs.map(([key,label])=>btn(label,'data-profile-tab="'+key+'" '+(profileTab===key?'aria-current="page"':''),profileTab===key?'primary':'secondary')).join('')+'</nav>'+
   btn('Message student','data-op-page="communication"','secondary')+body);
 }
 function view(){
  if(page==='workflows'&&!own()){
   const approved=w.requests.filter(r=>r.status==='approved');
   const reviews=(w.agentReviews??[]).map(r=>line(
    r.type.toLowerCase().replaceAll('_',' '),
    [r.status,(r.agent_status??'local rules').replaceAll('-',' '),r.model].filter(Boolean).join(' · '),
    r.recommendation?e(r.recommendation.replaceAll('-',' ')):e(r.error??'')
   )).join('');
   return pane('Run workflow',form('run-workflow',val('kind','attendance'),'Review recorded attendance')+
    (approved.length?form('run-workflow',val('kind','coverage')+select('Approved leave','leave',approved.map(r=>[r.id,r.teacher_name+' · '+r.start+' to '+r.end]))+fld('Coverage date','date','date',w.today,'required'),'Plan substitution coverage'):none('Approve leave to plan coverage manually.')))+
    pane('Specialist reviews',reviews||none('No specialist reviews yet.'))+
    pane('Workflow Activity',(w.workflows??[]).map(row=>'<details class="hub-block"><summary>'+e((({coverage:'Substitute coverage',attendance:'Attendance review',overdue:'Overdue coverage check'})[row.kind]??row.kind.replaceAll('-',' '))+' · '+row.source+' · '+row.status.replaceAll('-',' '))+'</summary><p>'+e(row.summary)+'</p><p>Record '+e(row.entity)+'</p><ol>'+row.steps.map(step=>'<li>'+e(step.summary)+'</li>').join('')+'</ol>'+(row.kind==='coverage'||row.kind==='overdue'?btn('Open substitution coordination','data-op-page="offers"','secondary'):'')+'</details>').join('')||none('No workflow runs yet.'));
  }
  if(page==='assistant')return assistantView();
  if(page==='tasks')return staffTaskView();
  if(page==='dashboard'&&own())return teacherHome();
  if(page==='personal')return personal();
  if(page==='communication'){
   const pupil=w.students.find(s=>s.identifier===selectedStudent);
   const audience=[['','Choose a recipient'],...w.coordination.map(c=>['Class '+c.class+' '+c.section,'Whole class · '+c.class+' '+c.section]),...w.students.map(s=>[s.identifier,s.name+' · '+s.class+' '+s.section])];
   return pane('Message a student or class',form('student-message',select('Recipient','recipient',audience,pupil?.identifier,'required')+area('Message','message','',true),'Review recipients'))+
    pane('Staff conversations',btn('Open staff conversations','data-open-staff','secondary'));
  }
  if(page==='dashboard')return pane(own()?'Your teaching workspace':'School operations',own()?(w.teacher?line(w.teacher.name,w.teacher.department||w.teacher.subject||'Linked teacher')+line('Assigned students',w.students.length+' active students')+line('Today’s timetable',w.timetable.length+' periods')+line('Substitution responses needed',w.offers.filter(o=>o.status==='active').length+' active requests'):none('Your staff account has no linked imported teacher. Ask the principal to link it.')):(w.agent.configured?line(w.agent.connected?'External agent connected':'External agent awaiting connection',w.agent.pending+' unacknowledged events'+(w.agent.lastSeen?' · Last contact '+w.agent.lastSeen:'')):line(w.agent.provider?.model||'Local school workflows',w.agent.provider?.lastError||({ready:'Gemini connected',unverified:'Gemini configured, awaiting first request','missing-key':'Rule-based workflows available. Add a Gemini key to enable AI.'})[w.agent.provider?.state]||'Local workers active','<a href="/staff/api/ops/diagnostics" target="_blank" rel="noopener">Workflow diagnostics</a>'))+line('Teacher leave',w.requests.filter(x=>x.status==='approved').length+' approved · '+w.requests.filter(x=>x.status.startsWith('awaiting')).length+' awaiting review')+line('Timetable coordination',w.proposals.filter(x=>x.status==='unresolved').length+' unresolved · '+w.proposals.filter(x=>x.status==='reserved').length+' reserved')+w.agent.failures.map(f=>line(f.entity,f.created+' · '+JSON.stringify(JSON.parse(f.payload)))).join(''))+notifications();
  if(page==='leave')return left();
  if(page==='offers')return offers();
  if(page==='assignments')return assignment();
  if(page==='notifications')return notifications();
  if(page==='timetable')return own()?scheduleView()+academicCalendar()+consultations():pane('Effective timetable',dateForm()+schedules(w.timetable))+pane('Recurring timetable',schedules(w.regular));
  if(page==='changes'){
   const next=new Date(w.today+'T12:00:00Z');next.setUTCDate(next.getUTCDate()+1);const tomorrow=next.toISOString().slice(0,10);
   const pending=w.offers.filter(o=>o.status==='active');
   const shown=w.overrides.filter(o=>changeFilter==='today'?o.date===w.today:changeFilter==='tomorrow'?o.date===tomorrow:changeFilter==='completed'?o.date<w.today:changeFilter==='action'?false:o.date>=w.today);
   return pane('Today’s Schedule Updates',select('Show','changeFilter',[['today','Today'],['tomorrow','Tomorrow'],['upcoming','Upcoming'],['completed','Completed'],['action','Requires action']],changeFilter)+
    (changeFilter==='action'?pending.map(o=>line(o.slot?.subject??'Substitution offer',o.date+' · '+o.slot?.start,btn('Open requests','data-op-page="offers"'))).join('')||none('No pending responses.'):
    shown.map(o=>line(o.date+' · '+o.original.subject+' · '+o.original.class+o.original.section,o.original.start+' / '+o.original.room+' → '+(o.updated.cancelled?'Cancelled':o.updated.start+' / '+o.updated.room),status(o.updated.cancelled?'Cancelled':'Confirmed'))).join('')||none('No applicable schedule changes.')));
  }
  if(page==='students'){
   const p=w.students.find(x=>x.identifier===selectedStudent);
   const list=w.students.filter(x=>!classFilter||x.class+x.section===classFilter);
   return '<div class="teacher-split">'+pane('My Students','<div class="teacher-filter">'+select('Class and section','classFilter',[['','All assigned classes'],...classes().map(x=>[x,x])],classFilter)+fld('Search names or IDs','search','search',rosterQuery)+'</div>'+
    '<div class="ops-roster">'+(list.map(s=>{
     const search=(s.name+' '+s.identifier).toLowerCase();
     return '<div data-search="'+e(search)+'" '+(!search.includes(rosterQuery.toLowerCase())?'hidden':'')+'>'+line(s.name,'Class '+s.class+' '+s.section+' · '+s.identifier,btn(s.identifier===selectedStudent?'Selected':'View profile','data-op-student="'+e(s.identifier)+'"','secondary'))+'</div>';
    }).join('')||none('No students are enrolled in these classes.'))+'</div>')+
   (p?studentProfile(p):pane('Student profile',none('Choose a student to see attendance, marks and deadlines.')))+'</div>';
  }
  if(page==='classes'){
   const current=w.coordination.find(c=>c.class+c.section===classOpened)??w.coordination[0];
   const choices=w.coordination.map(c=>btn('Class '+e(c.class+' '+c.section),'data-class-view="'+e(c.class+c.section)+'" '+(c===current?'aria-current="true"':''),c===current?'primary':'secondary')).join('');
   if(!current)return pane('My Classes',none('Your assigned classes will appear after the timetable is imported and linked.'));
   const periods=w.weekly.filter(p=>p.class===current.class&&p.section===current.section);
   return pane('My Classes','<nav class="hub-inline" aria-label="Assigned classes">'+choices+'</nav>')+
    '<div class="teacher-split">'+pane('Class '+current.class+' '+current.section,btn('Open student roster','data-op-class="'+e(current.class+current.section)+'"','primary')+'<h3>My periods</h3>'+schedules(periods)+
    '<h3>Shared deadlines</h3>'+commitmentList(current.commitments))+
    pane('Teaching team',current.teachers.map(t=>line(t.name,t.subject,t.member&&t.identifier!==w.teacher.identifier?btn('Message','data-message-teacher="'+e(t.member)+'"'):'')).join('')+
    '<h3>Syllabus and examinations</h3>'+(w.academics.filter(r=>periods.some(p=>p.subject===r.subject)).map(r=>line(r.title,r.subject+' · '+r.kind+' · '+(r.date??'')+' '+(r.notes??''))).join('')||none('No academic plans for this class’s subjects.')))+'</div>';
  }
  if(page==='attendance'){
   const period=w.timetable.find(p=>p.identifier===attendancePeriod)??w.timetable[0];
   const roster=period?w.students.filter(s=>s.class===period.class&&s.section===period.section):[];
   return pane('Record period attendance',dateForm()+(period&&w.date<=w.today?form('instruction',val('action','attendance')+periodFields(period.identifier)+select('Student','student',[['','Choose a student'],...roster.map(s=>[s.identifier,s.name])],attendanceStudent,'required')+select('Status','status',['present','absent','late','excused'].map(x=>[x,x]))+fld('Correction reason (when replacing a saved value)','note'),'Save attendance'):none(w.date>w.today?'Attendance opens on the day of the class.':'No classes to record on this date.')))+pane('Attendance history',[...w.registers,...w.canonicalAttendance].map(r=>line((w.students.find(s=>s.identifier===r.student)?.name??r.student)+' · '+r.date,r.status)).join('')||none('No attendance data for your classes.'));
  }
  if(page==='progress')return pane('Record lesson or student progress',dateForm()+(w.timetable.length?form('instruction',periodFields()+select('Update type','action',[['lesson-complete','Lesson completed'],['missed-lesson','Missed lesson'],['syllabus-progress','Syllabus progress'],['observation','Student observation']])+select('Student (for observations)','student',pupils())+area('Notes','note','',true),'Save progress'):none('No applicable period to record.')))+pane('Progress log',w.progress.map(r=>line(r.date+' · '+r.kind,r.note)).join('')||none('No progress updates.'))+pane('Academic marks',w.marks.map(r=>line(r.student+' · '+r.subject+' · '+r.assessment,r.score+' / '+r.total)).join('')||none('No marks for assigned subjects.'));
  if(own())return pane('My Profile',w.teacher?line(w.teacher.name,w.teacher.identifier+' · '+(w.teacher.department??'')+' · '+(w.teacher.qualification??'')):none('No linked teacher profile.'));
  return pane('Link teacher accounts',form('link',select('Imported teacher','teacher',w.teachers.map(t=>[t.identifier,t.name+' · '+t.identifier]))+select('Active staff account','member',w.members.map(m=>[m.id,m.name])),'Link account'))+
   pane('Student academic access',form('student-invite',fld('Imported student identifier','student','text','','required'),'Create activation link')+(invite?'<label>Private student activation link<input readonly value="'+e(invite)+'"></label>':''))+
   pane('External service configuration','<p>School integration ID</p><code>'+e(w.schoolId)+'</code><p>The API accepts school-scoped credentials supplied by the server operator.</p>');
 }
 function draw(){
  if(close||!w)return;
  const group=own()?teacherGroups.find(items=>items.some(([key])=>key===page)):null;
  if(!group&&!tabs().some(t=>t[0]===page)&&!(own()&&['notifications','tasks','assistant'].includes(page)))page='dashboard';
  root.innerHTML='<header class="hub-head"><div><h1>'+(own()?'Teacher Workspace':'Principal Operations')+'</h1><p role="status" class="ops-connection">'+(connection?'Connected to the shared school server':'Reconnecting to the school server…')+'</p></div><div class="hub-inline">'+btn('School home','data-workspace-home','secondary')+btn('Staff communication','data-open-staff','secondary')+'</div></header><nav class="hub-tabs" aria-label="School operations">'+tabs().map(([key,label])=>btn(e(label),'data-op-page="'+key+'" '+(page===key?'aria-current="page"':''),page===key?'primary':'quiet')).join('')+'</nav><main class="hub-content ops-view">'+view()+'</main>';
  if(own()){
   root.classList.add('teacher-operations');
   root.querySelector('.hub-head > div').insertAdjacentHTML('afterbegin','<span class="teacher-wordmark">ClassWeave</span>');
   if(group&&group[0][0]!==page){
    const parent=root.querySelector('.hub-tabs [data-op-page="'+group[0][0]+'"]');
    parent?.setAttribute('aria-current','true');
   }
   root.querySelector('.hub-head .hub-inline').insertAdjacentHTML('afterbegin',btn('Action inbox','data-op-page="notifications"','secondary'));
   root.insertAdjacentHTML('beforeend','<button type="button" class="btn primary teacher-chat-launch" data-chat-toggle aria-controls="teacher-chat" aria-expanded="'+chatOpen+'"><span aria-hidden="true">▤</span> Assistant</button>'+
    (chatOpen?'<aside class="teacher-chat" id="teacher-chat" aria-label="Teacher Assistant"><div class="teacher-chat-head">'+btn('Close','data-chat-toggle','secondary')+'</div>'+assistantView()+'</aside>':''));
   root.querySelector('.hub-head .hub-inline').insertAdjacentHTML('afterbegin',btn(w.departmentLead?'Department tasks':'My staff tasks','data-op-page="tasks"','secondary'));
   root.querySelector('.hub-head .hub-inline').insertAdjacentHTML('beforeend',btn('Sign out','data-home-signout','secondary'));
   if(group)root.querySelector('.ops-view').insertAdjacentHTML('afterbegin','<nav class="ops-subnav" aria-label="Section views">'+group.map(([key,label])=>btn(label,'data-op-page="'+key+'" '+(page===key?'aria-current="page"':''),page===key?'primary':'quiet')).join('')+'</nav>');
   showTaskPopup();
  }
 }
 const refresh=async(force=false)=>{
  if(close)return;
  try{
   const next=await api('workspace'+(date?'?date='+encodeURIComponent(date):''));
   next.coordination ??= [];
   next.personal ??= [];
   if(close)return;
   const changed=JSON.stringify(w)!==JSON.stringify(next)||!connection;
   const known=new Set(w?.notices.map(n=>n.id)??[]);
   const latest=w&&next.notices.find(n=>!known.has(n.id)&&!n.seen);
   if(latest&&latest.kind==='substitution-offer')feedback(latest.body+' Open Substitution Requests.');
   connection=true;w=next;
   if(force||changed&&(!root.contains(document.activeElement)||!document.activeElement.closest('form,select,textarea,input')))draw();
   else if(root.querySelector('.ops-connection'))root.querySelector('.ops-connection').textContent='Connected to the shared school server';
  }catch(err){
   if(close)return;
   connection=false;
   if(force&&!w)root.innerHTML='<p class="hub-loading">'+e(err.message)+'</p>'+btn('School home','data-workspace-home');
   else if(root.querySelector('.ops-connection'))root.querySelector('.ops-connection').textContent='Reconnecting to the school server…';
  }
 };
 async function click(event){
  const d=event.target.closest('button')?.dataset;
  if(!d||busy||!w)return;
  try{
   if('chatToggle'in d||'chatOpen'in d){chatOpen='chatOpen'in d||!chatOpen;draw();root.querySelector(chatOpen?'#teacher-chat [name="request"]':'.teacher-chat-launch')?.focus();return;}
   if(d.profileTab){profileTab=d.profileTab;draw();root.querySelector('[data-profile-tab="'+profileTab+'"]')?.focus();return;}
   if(d.classView){classOpened=d.classView;draw();return;}
   if(d.taskAccept){busy=true;try{await api('staff-task',{action:'accept',id:d.taskAccept});await refresh(true);feedback('Task accepted. The sender has been notified.');}finally{busy=false;}return;}
   if(d.taskLater){dismissedTasks.add(d.taskLater);draw();return;}
   if(d.scheduleDate){
    date=d.scheduleDate;
    const controlText=event.target.closest('button').textContent;
    await refresh(true);
    const replacement=[...root.querySelectorAll('[data-schedule-date]')].find(control=>control.textContent===controlText);
    (replacement??root.querySelector('[data-op-form="date"] input'))?.focus({preventScroll:true});
    main()?.classList.add('schedule-enter');
    return;
   }
   if(d.opPage||d.attendancePeriod||'opGrading'in d){
    if(d.attendancePeriod){attendancePeriod=d.attendancePeriod;attendanceStudent='';}
    gradingOnly='opGrading'in d;page=d.opPage||(d.attendancePeriod?'attendance':'assignments');edit=null;draw();
    const target=main();
    target.setAttribute('tabindex','-1');target.focus({preventScroll:true});target.scrollIntoView({block:'nearest'});
    target.classList.add('ops-enter');
   }
   if(d.opStudent){selectedStudent=d.opStudent;profileTab='overview';draw();}
   if(d.opClass){page='students';classFilter=d.opClass;selectedStudent='';rosterQuery='';draw();}
   if(d.opEdit){edit=d.opEdit;draw();}
   if(d.opCancel&&confirm('Cancel this assignment?')){await api('assignment',{id:d.opCancel,action:'cancel'});edit=null;await refresh(true);}
   if(d.opExtract){busy=true;try{await api('extract-letter',{id:d.opExtract});feedback('Text extracted. Review the dates before approval.');await refresh(true);}finally{busy=false;}}
   if(d.opNotice){await api('ack',{id:d.opNotice});await refresh(true);}
  }catch(err){feedback(err.message);}
 }
 function input(event){
  if(event.target.name==='request')assistantText=event.target.value;
  if(event.target.name==='search'){
   rosterQuery=event.target.value;
   const q=event.target.value.toLowerCase();
   for(const node of root.querySelectorAll('[data-search]'))node.hidden=!node.dataset.search.includes(q);
  }
 }
 function change(event){
  if(event.target.name==='submissionFilter'){submissionFilter=event.target.value;draw();root.querySelector('[name="submissionFilter"]')?.focus();}
  if(event.target.name==='audience'){
   const field=event.target.form.querySelector('[data-student-targets]');
   if(field){field.hidden=event.target.value==='class';field.disabled=field.hidden;}
  }
  if(event.target.hasAttribute('data-assignment-period')){
   const slot=w.weekly.find(p=>p.identifier===event.target.value);
   const field=event.target.form.querySelector('[data-student-targets]');
   if(field)field.innerHTML='<legend>Select students</legend>'+w.students.filter(s=>s.class===slot?.class&&s.section===slot?.section).map(s=>'<label class="hub-check"><input type="checkbox" name="students" value="'+e(s.identifier)+'">'+e(s.name)+'</label>').join('');
  }
  if(page==='attendance'&&event.target.name==='period'){
   attendancePeriod=event.target.value;attendanceStudent='';
   draw();root.querySelector('[name="period"]')?.focus();
  }
  if(page==='attendance'&&event.target.name==='student')attendanceStudent=event.target.value;
  if(event.target.name==='kind'){
   const fields=event.target.form.querySelector('[data-task-fields]');
   if(fields){fields.hidden=event.target.value==='note';fields.disabled=fields.hidden;}
  }
  if(event.target.name==='classFilter'){classFilter=event.target.value;draw();}
  if(event.target.name==='changeFilter'){changeFilter=event.target.value;draw();}
 }
 async function submit(event){
  const route=event.target.dataset.opForm;
  if(!route)return;
  event.preventDefault();event.stopPropagation();
  if(busy)return;
  const values=new FormData(event.target),data=Object.fromEntries(values);
  busy=true;
  try{
   if(route==='date'){
    date=data.date;await refresh(true);
    if(page==='timetable'&&own())main()?.classList.add('schedule-enter');
    root.querySelector('[data-op-form="date"] input')?.focus({preventScroll:true});
    return;
   }
   if(data.file){data.attachment=await readAttachment(data.file);delete data.file;}
   if(data.staffAttachment){data.attachment={staffAttachment:data.staffAttachment};delete data.staffAttachment;}
   if(route==='assignment'&&data.due)data.due=new Date(data.due).toISOString();
   if(route==='teacher-catch-up'&&data.due)data.due=new Date(data.due).toISOString();
   if(route==='teacher-assist')data.student=selectedStudent;
   if(route==='assignment'&&data.audience){data.students=data.audience==='class'?null:values.getAll('students');}
   if(route==='staff-task'&&data.action==='lead')data.enabled=data.enabled==='true';
   if(route==='propose'){
    data.candidates=values.getAll('candidates').filter(Boolean).map(teacher=>({teacher}));
    data.deadline=new Date(Date.now()+Number(data.minutes)*60000).toISOString();
    data.changes={...(data.lesson?{lesson:data.lesson}:{}),...(values.has('cancelled')?{cancelled:true}:{})};
   }
   if(route==='leave'&&data.action==='approve'&&!own()){
    const request=w.requests.find(item=>item.id===data.id);
    const choice=await reviewDialog({
     title:'Approve teacher leave',
     details:[request?.teacher_name,[data.start,data.end].filter(Boolean).join(' to '),'The teacher will receive the decision. Any affected periods enter coverage planning.'].filter(Boolean),
     confirm:'Approve leave'
    });
    if(choice!=='accept'||close)return;
   }
   if(route==='proposal-action'&&['approve','finalize'].includes(data.action)){
    const proposal=w.proposals.find(item=>item.id===data.id);
    const finalizing=data.action==='finalize';
    const choice=await reviewDialog({
     title:finalizing?'Confirm timetable change':'Review substitution offers',
     details:[proposal?[proposal.period,proposal.date].join(' · '):'',finalizing?'Publish the approved change to the timetable.':'Issue substitution offers to the eligible staff listed in the proposal.'].filter(Boolean),
     items:(proposal?.candidates??[]).map(candidate=>w.teachers.find(teacher=>teacher.identifier===candidate.teacher)?.name??candidate.teacher),
     confirm:finalizing?'Publish timetable change':'Issue offers'
    });
    if(choice!=='accept'||close)return;
   }
   const reply=await api(route,data);
   if(['teacher-assist','teacher-assist-confirm','teacher-catch-up','student-message'].includes(route)){
    assistantReply=route==='teacher-assist-confirm'?{message:reply.kind==='student-message'?'Message sent to '+reply.count+' student inbox(es).':'Assignment published to the intended students.'+(reply.followUp?' Private follow-up added.':'')}:route==='teacher-catch-up'?{...reply,workflow:'catch-up'}:reply;
    if(route==='student-message')chatOpen=true;
    if(reply.plan){
     const plan=reply.plan, message=plan.kind==='student-message';
     const choice=await reviewDialog({
      title:message?'Review student message':'Review assignment draft',
      details:[plan.title,plan.details].filter(Boolean),
      items:message?plan.recipients.map(recipient=>recipient.name):
       [plan.className+' · '+plan.subject,plan.maximum+' marks',new Date(plan.due).toLocaleString()],
      confirm:message?'Send to student inboxes':'Publish assignment'
     });
     if(choice==='accept'&&!close){
      const completed=await api('teacher-assist-confirm',{id:plan.id});
      assistantReply={message:completed.kind==='student-message'?'Message sent to '+completed.count+' student inbox(es).':'Assignment published to the intended students.'};
      feedback(assistantReply.message);
     }
    }else if((route==='teacher-assist'||route==='teacher-catch-up')&&(reply.question||reply.message)){
     await reviewDialog({
      title:route==='teacher-catch-up'?'Catch-Up AI Agent':'Teacher AI Assistant',
      badge:reply.mode||'AI Agent',
      details:[reply.question||reply.message]
     });
    }
    if(reply.page){page=reply.page;if(reply.student)selectedStudent=reply.student;if(reply.profileTab)profileTab=reply.profileTab;if(reply.date)date=reply.date;else if(reply.page==='timetable')date=w.today;feedback(reply.message);}
    if(assistantReply.message)assistantText='';
    await refresh(true);
    const result=root.querySelector('.teacher-assistant-result');
    result?.setAttribute('tabindex','-1');result?.focus();return;
   }
   if(route==='student-invite')invite=reply.link;
   if(['assignment','personal-item'].includes(route))edit=null;
   feedback(route==='personal-item'?'Saved to your private space.':route==='student-invite'?'Activation link created.':'Saved to the shared school workspace.');
   await refresh(true);
  }catch(err){feedback(err.message);}finally{busy=false;}
 }
 const keyboard=event=>{if(event.key==='Escape'&&chatOpen&&event.target.closest('#teacher-chat')){chatOpen=false;draw();root.querySelector('.teacher-chat-launch')?.focus();}};
 root.addEventListener('click',click);root.addEventListener('submit',submit);root.addEventListener('input',input);root.addEventListener('change',change);root.addEventListener('keydown',keyboard);
 root.innerHTML='<p class="hub-loading">Loading operations…</p>';
 void refresh(true);loop=setInterval(()=>{if(!busy)void refresh();},1700);
 return ()=>{close=true;clearInterval(loop);root.classList.remove('teacher-operations');root.removeEventListener('click',click);root.removeEventListener('submit',submit);root.removeEventListener('input',input);root.removeEventListener('change',change);root.removeEventListener('keydown',keyboard);};
}

