import {reviewDialog} from '/review-dialog.js';
const app=document.querySelector('#student-app'),note=document.querySelector('#notice');
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let invite=location.hash.slice(1),workspace=null,date='',busy=false,connected=true,demoMode=false,demoAccounts=[];
let pendingDraw=false,workFilter='All',subjectFilter='All',scheduleView='Today',notifFilter='All',requestFilter='All';
let page='Home',chat=false,notifOpen=false,commandText='',commandReply='';
const pages=['Home','My Learning','My Work','My Schedule','Study Planner','My Progress','Teachers & Requests','My Records'];
const panel=(name,body,id='')=>'<section class="hub-box"'+(id?' id="'+esc(id)+'"':'')+'><h2>'+esc(name)+'</h2>'+body+'</section>';
const entries=(rows,format,empty)=>rows.map(row=>'<div class="ops-row">'+format(row)+'</div>').join('')||'<p class="ops-empty">'+esc(empty)+'</p>';
const tag=(text,tone='')=>'<span class="student-tag'+(tone?' '+tone:'')+'">'+esc(text)+'</span>';
const hidden=(name,value)=>'<input type="hidden" name="'+name+'" value="'+esc(value)+'">';
const deferredAssignments=new Set(),deferredAlerts=new Set();
const acceptAssignmentButton=id=>'<button class="btn primary" data-accept-assignment="'+esc(id)+'">Accept assignment</button>';
const urgentKinds=new Set(['schedule-update','activity-rescheduled','activity-cancelled','extension-response','resubmission-response','group-offer','assignment-updated','assignment-published','consultation-alternative','consultation-confirm']);
if(invite)history.replaceState(null,'',location.pathname);

function say(message){note.hidden=false;note.textContent=message;clearTimeout(say.timer);say.timer=setTimeout(()=>note.hidden=true,4600);}
async function api(path,data){
 const res=await fetch('/student/api/'+path,data?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)}:{});
 const value=await res.json();if(!res.ok){const err=Error(value.error);err.status=res.status;throw err;}return value;
}
function readFileAsBase64(file){
 if(file.size>5*1024*1024)throw Error('Choose a file under 5 MB.');
 return new Promise((resolve,reject)=>{
  const reader=new FileReader();
  reader.onload=()=>resolve({name:file.name,data:String(reader.result).split(',')[1]});
  reader.onerror=()=>reject(Error('Unable to read file.'));
  reader.readAsDataURL(file);
 });
}
function login(){
 const demoHtml=demoMode&&!invite&&demoAccounts.length?'<div class="demo-box" aria-label="Demo credentials"><div class="demo-box-head"><strong>Demo Credentials</strong><span>Synthetic demo environment</span></div>'+
  demoAccounts.map((acc,idx)=>'<div class="demo-account">'+
   '<div class="demo-account-title"><strong>'+esc(acc.label)+'</strong>'+(acc.secondary?'<small>'+esc(acc.secondary)+'</small>':'')+'</div>'+
   '<div class="demo-cred-row"><span>School Email</span><code>'+esc(acc.email)+'</code><button type="button" class="btn mini quiet" data-copy-text="'+esc(acc.email)+'">Copy email</button></div>'+
   '<div class="demo-cred-row"><span>Password</span><code>'+esc(acc.password)+'</code><button type="button" class="btn mini quiet" data-copy-text="'+esc(acc.password)+'">Copy password</button></div>'+
   '<div class="demo-cred-actions"><button type="button" class="btn secondary" data-use-demo="'+idx+'">Use Demo Credentials</button><button type="button" class="btn primary" data-demo-login="'+idx+'">Demo Login</button></div>'+
  '</div>').join('')+'</div>':'';
 app.innerHTML='<main class="gate"><section class="gate-brand"><div class="brand-mark">C</div><div><strong>ClassWeave</strong><small>Student workspace</small></div><h1>Your learning day, organized.</h1><p>View your timetable, submit assignments, track marks, and plan your study sessions.</p></section><section class="gate-form"><a class="back" href="/">← Choose another workspace</a><h2>'+(invite?'Activate student account':'Student Sign-In')+'</h2><p>'+(invite?'Choose a password to activate your student account.':'Sign in with your student school email (or student ID) and password.')+'</p>'+demoHtml+'<form id="student-login-form" data-action="'+(invite?'join':'login')+'">'+
 (!invite?'<label>School email or Student ID<input name="email" type="text" required autocomplete="username" placeholder="student@classweave.test"></label>':'')+
 '<label>Password<input id="student-password" type="password" name="password" required autocomplete="'+(invite?'new-password':'current-password')+'" '+(invite?'minlength="12"':'')+'></label><button type="button" class="btn quiet" data-student-password aria-controls="student-password" aria-pressed="false">Show password</button><p id="student-login-error" class="gate-error" role="alert" hidden></p><button class="btn primary">'+(invite?'Activate account':'Sign in')+'</button></form></section></main>';
}
function noticeTarget(n){
 const map={'schedule-update':'My Schedule','activity-rescheduled':'My Schedule','activity-cancelled':'My Schedule','activity-scheduled':'My Schedule','extension-response':'My Work','resubmission-response':'My Work','group-offer':'My Work','group-task':'My Work','group-file':'My Work','assignment-published':'My Work','assignment-updated':'My Work','assignment-cancelled':'My Work','feedback-released':'My Progress','performance-observation':'My Progress','attendance-update':'My Progress','learning-material':'My Learning','recovery-verified':'My Learning','study-plan':'Study Planner','study-plan-failed':'Study Planner','command-completed':'Study Planner','academic-answer':'Teachers & Requests','consultation-confirm':'Teachers & Requests','consultation-alternative':'Teachers & Requests','consultation-decline':'Teachers & Requests','student-request-resolved':'Teachers & Requests','fee-update':'My Records'};
 return map[n.kind]||'Home';
}
function fmtClock(ms){
 const s=Math.max(0,Math.floor(ms/1000)),m=Math.floor(s/60),sec=s%60,h=Math.floor(m/60),min=m%60;
 return (h?String(h).padStart(2,'0')+':':'')+String(min).padStart(2,'0')+':'+String(sec).padStart(2,'0');
}
function attendanceStats(w){
 const presence=new Map();
 for(const r of [...w.importedAttendance,...w.attendance])presence.set(r.date+'|'+r.period,r);
 const allRows=[...presence.values()];
 const present=allRows.filter(r=>r.status==='present').length;
 const late=allRows.filter(r=>r.status==='late').length;
 const absent=allRows.filter(r=>r.status==='absent').length;
 const excused=allRows.filter(r=>r.status==='excused').length;
 const denom=present+late+absent;
 const pct=denom?Math.round(100*(present+late)/denom):null;
 const byDate=new Map();
 for(const r of allRows){const list=byDate.get(r.date)??[];list.push(r);byDate.set(r.date,list);}
 let consecutive=0,maxConsec=0;
 for(const d of [...byDate.keys()].sort()){
  const rows=byDate.get(d);
  if(rows.some(r=>r.status==='absent')&&!rows.some(r=>r.status==='present'||r.status==='late')){consecutive++;maxConsec=Math.max(maxConsec,consecutive);}
  else consecutive=0;
 }
 const bySubj=new Map();
 for(const r of w.attendance){
  const key=r.subject||'General';const cur=bySubj.get(key)??{present:0,late:0,absent:0,excused:0};
  if(cur[r.status]!=null)cur[r.status]++;bySubj.set(key,cur);
 }
 return {allRows,present,late,absent,excused,denom,pct,consecutive:maxConsec,bySubj};
}

function renderHome(w){
 const nowTime=new Intl.DateTimeFormat('en-GB',{timeZone:w.timezone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date());
 const next=w.todaySchedule.find(p=>p.end>nowTime);
 const pendingWork=w.assignments.filter(a=>!a.submitted&&a.score==null);
 const dueToday=pendingWork.filter(a=>new Intl.DateTimeFormat('en-CA',{timeZone:w.timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(a.due))===w.today);
 const todayTasks=w.tasks.filter(t=>!t.completed&&(t.date===w.today||!t.date));
 const todayReminders=w.reminders.filter(r=>!r.completed&&r.date===w.today);
 const todayChanges=[...w.todaySchedule.filter(p=>p.override),...(w.cancelledToday??[])];
 const changeBanner=todayChanges.length?'<div class="student-banner-alert"><strong>Today’s timetable changes:</strong> '+todayChanges.map(c=>esc(c.subject+' '+(c.cancelled?'cancelled':c.substituted?'substitute '+c.teacher:c.roomChanged?'room '+c.room:'updated')+' ('+c.start+'–'+c.end+')')).join(' · ')+' <button class="btn mini" data-today>View schedule</button></div>':'';
 const quickActions='<div class="student-quick-grid">'+
  '<button class="btn primary" data-today>View today’s schedule</button>'+
  (pendingWork.length?'<button class="btn secondary" data-page="My Work">Open pending assignment</button>':'')+
  '<button class="btn secondary" data-page="Study Planner">Start studying</button>'+
  '<button class="btn secondary" data-page="Teachers & Requests">Ask a teacher</button>'+
  '</div>';
 const homeLead='<section class="student-lead"><p>'+esc(w.today)+'</p><h2>'+esc(next?(next.start<=nowTime?'In class · ':'Next class · ')+next.subject:'Your school day')+'</h2><p>'+esc(next?[next.start+'–'+next.end,next.teacher,next.room].filter(Boolean).join(' · '):'No further classes on today’s timetable.')+'</p>'+quickActions+'</section>';
 const exams=panel('Upcoming examinations & milestones',entries(w.academicCalendar.filter(r=>r.date>=w.today).slice(0,5),r=>'<div><strong>'+esc(r.title)+'</strong><p>'+esc([r.kind,r.subject,r.date,r.start+'–'+r.end,r.room].filter(Boolean).join(' · '))+'</p></div>','No upcoming examinations or milestones.'));
 const todayList=panel('Today’s academic responsibilities',
  entries(dueToday,a=>'<div><strong>Due today · '+esc(a.title)+'</strong><p>'+esc(a.subject)+'</p></div>','')+
  entries(todayTasks.slice(0,4),t=>'<div><strong>Study · '+esc(t.title)+'</strong><p>'+esc(t.subject||'General')+(t.start?' · '+t.start+'–'+t.end:'')+'</p></div>','')+
  entries(todayReminders,r=>'<div><strong>Reminder · '+esc(r.title)+'</strong><p>'+esc(r.time||r.date)+'</p></div>','')+
  (dueToday.length+todayTasks.length+todayReminders.length===0?'<p class="ops-empty">No urgent responsibilities due today.</p>':''));
 const recentFeedback=w.assignments.filter(a=>a.score!=null&&a.feedback).slice(0,4);
 const feedbackPanel=panel('Recent teacher feedback',entries(recentFeedback,a=>'<div><strong>'+esc(a.title)+' ('+esc(a.score+'/'+a.maximum)+')</strong><p>'+esc(a.feedback)+'</p></div>','No teacher feedback released yet.'));
 const activeRequests=[...w.questions.filter(q=>!q.answered).map(q=>({label:'Question · '+q.title,status:q.status||'open'})),...w.requests.filter(r=>!r.resolved).map(r=>({label:r.kind+' · '+r.reference,status:r.status||'submitted'}))];
 const activeReqPanel=panel('Active academic requests',entries(activeRequests.slice(0,5),r=>'<strong>'+esc(r.label)+'</strong>'+tag(r.status),'No active requests.'));
 const unreadImportant=w.notices.filter(n=>!n.seen&&urgentKinds.has(n.kind)).slice(0,4);
 const notifPanel=panel('Important updates',entries(unreadImportant,n=>'<div><p>'+esc(n.body)+'</p></div><button class="btn quiet" data-ack="'+esc(n.id)+'">Mark read</button>','No unread important notifications.'));
 return changeBanner+homeLead+'<div class="student-grid-2">'+todayList+exams+'</div><div class="student-grid-2">'+panel('Work to submit',entries(pendingWork.slice(0,6),a=>'<div><strong>'+esc(a.title)+'</strong><p>'+esc(a.subject+' · Due '+new Date(a.due).toLocaleDateString())+'</p></div><button class="btn secondary" data-page="My Work">Open work</button>','No assignments awaiting submission.'))+feedbackPanel+'</div><div class="student-grid-2">'+activeReqPanel+notifPanel+'</div>';
}

function renderLearning(w){
 const subjects=[...new Set(w.subjects.map(s=>s.subject))];
 const pills='<div class="student-pill-bar"><button class="student-pill'+(subjectFilter==='All'?' active':'')+'" data-subject-filter="All">All subjects</button>'+subjects.map(s=>'<button class="student-pill'+(subjectFilter===s?' active':'')+'" data-subject-filter="'+esc(s)+'">'+esc(s)+'</button>').join('')+'</div>';
 const filteredSubjects=w.subjects.filter(s=>subjectFilter==='All'||s.subject===subjectFilter);
 const subjectCards=panel('My subjects',pills+entries(filteredSubjects,r=>{
  const subjWork=w.assignments.filter(a=>a.subject===r.subject);
  const subjMarks=w.marks.filter(m=>m.subject===r.subject);
  const subjRes=w.resources.filter(res=>res.subject===r.subject);
  return '<div><strong>'+esc(r.subject)+'</strong><p>Teacher: '+esc(r.name)+'</p><p>'+esc(subjRes.length+' materials · '+subjWork.length+' activities · '+subjMarks.length+' marks')+'</p></div>';
 },'No teaching assignments available.'));
 const filteredResources=w.resources.filter(r=>subjectFilter==='All'||r.subject===subjectFilter);
 const materials=panel('Subject library','<label>Search learning materials<input type="search" data-resource-search placeholder="Search syllabus, topics, or notes..."></label>'+entries(filteredResources,r=>'<article class="student-card" data-resource><strong>'+esc(r.title)+'</strong> '+tag(r.kind)+'<p>'+esc(r.subject)+'</p><p>'+esc(r.description)+'</p>'+(r.file?'<a target="_blank" rel="noopener" href="/student/api/file?preview=1&id='+encodeURIComponent(r.file)+'">Preview</a> · <a href="/student/api/file?id='+encodeURIComponent(r.file)+'">Download</a>':'')+'</article>','Your teachers have not published materials yet.'));
 const recMap=new Map(w.recoveryProgress.map(r=>[r.date+'|'+r.period,r]));
 const missedFiltered=w.missed.filter(m=>subjectFilter==='All'||m.subject===subjectFilter);
 const missedLessons=panel('Missed-class recovery workspace',entries(missedFiltered,r=>{
  const rec=recMap.get(r.date+'|'+r.period);
  const mats=w.resources.filter(m=>m.subject===r.subject).slice(0,2);
  return '<div><strong>'+esc([r.date,r.subject||'Class',r.period].join(' · '))+'</strong>'+
   (rec?.teacher_verified?' '+tag('Teacher verified'):rec?.student_completed?' '+tag('Self-marked complete','info'):tag('Recovery pending','warn'))+
   (mats.length?'<p>Materials: '+mats.map(m=>m.file?'<a href="/student/api/file?id='+encodeURIComponent(m.file)+'">'+esc(m.title)+'</a>':esc(m.title)).join(', ')+'</p>':'')+
   '<form class="hub-inline" data-action="recovery">'+hidden('date',r.date)+hidden('period',r.period)+hidden('subject',r.subject||'General')+hidden('action',rec?.student_completed?'uncomplete':'complete')+'<input name="notes" placeholder="Recovery notes..." value="'+esc(rec?.notes??'')+'"><button class="btn secondary">'+(rec?.student_completed?'Undo completion':'Mark recovery complete')+'</button></form></div>';
 },'No absent periods recorded.'));
 return subjectCards+materials+missedLessons;
}

function renderWork(w){
 const filters=['All','Upcoming','Due today','Overdue','In progress','Submitted','Returned for correction','Completed'];
 const visible=w.assignments.filter(a=>{
  const deadline=new Intl.DateTimeFormat('en-CA',{timeZone:w.timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(a.due));
  const resub=w.resubmissions.some(r=>r.assignment===a.id&&r.status==='approved');
  return workFilter==='All'||(workFilter==='Upcoming'&&!a.submitted&&deadline>w.today)||(workFilter==='Due today'&&deadline===w.today)||(workFilter==='Overdue'&&!a.submitted&&Date.parse(a.due)<Date.now())||(workFilter==='In progress'&&!a.submitted&&(a.accepted||a.draft))||(workFilter==='Submitted'&&a.submitted&&a.score==null)||(workFilter==='Returned for correction'&&resub)||(workFilter==='Completed'&&a.score!=null&&!resub);
 });
 const filterBar='<div class="student-pill-bar">'+filters.map(f=>'<button class="student-pill'+(f===workFilter?' active':'')+'" data-work-pill="'+esc(f)+'">'+esc(f)+'</button>').join('')+'</div>';
 const assignments=visible.map(a=>{
  const resubApproved=w.resubmissions.some(r=>r.assignment===a.id&&r.status==='approved');
  const overdue=!a.submitted&&Date.parse(a.due)<Date.now();
  return '<article class="hub-block student-card"><h3>'+esc(a.title)+' '+tag(a.kind||'Assignment')+(overdue?' '+tag('Overdue','alert'):'')+'</h3>'+
   '<p>'+esc(a.subject+' · Teacher: '+(a.teacherName||a.teacher))+'</p>'+
   '<p class="ops-note">'+esc(a.instructions)+'</p>'+
   '<p>Due '+esc(new Date(a.due).toLocaleString())+' · Max '+esc(a.maximum)+' marks</p>'+
   (a.accepted?'<p class="hub-status">Accepted</p>':acceptAssignmentButton(a.id))+
   (a.attachment?'<p><a target="_blank" rel="noopener" href="/student/api/file?preview=1&id='+encodeURIComponent(a.attachment)+'">Preview attachment</a> · <a href="/student/api/file?id='+encodeURIComponent(a.attachment)+'">Download</a></p>':'')+
   (a.score==null||resubApproved?'<form data-action="submit"><input type="hidden" name="id" value="'+esc(a.id)+'"><label>Your submission<textarea name="body" maxlength="8000" placeholder="Write your response or attach a file below...">'+esc(a.draft??a.body)+'</textarea></label><div class="student-drop"><label>Upload answer file (drag & drop or choose, up to 5 MB)<input name="answer" type="file" accept=".pdf,.txt,.doc,.docx,.xlsx,.xls,.pptx,.ppt,.csv,.png,.jpg,.jpeg,.tif,.tiff"></label></div><div class="hub-inline"><button class="btn secondary" value="draft">Save written draft</button><button class="btn primary">'+(a.submitted?'Update submission':'Submit work')+'</button></div></form>':'<p><strong>Marks:</strong> '+esc(a.score)+' / '+esc(a.maximum)+'</p><p class="ops-note">'+esc(a.feedback)+'</p>')+
   (a.score!=null?'<details><summary>Corrected work / Resubmission</summary>'+entries(w.resubmissions.filter(r=>r.assignment===a.id),r=>esc(r.status+' · '+r.reason),'No resubmission request.')+'<form data-action="resubmission"><input type="hidden" name="id" value="'+esc(a.id)+'"><label>Reason<textarea name="reason" required></textarea></label><button class="btn secondary">Request resubmission</button></form></details>':'')+
   '<details><summary>Deadline extension</summary>'+entries(w.extensions.filter(x=>x.assignment===a.id),x=>esc(x.status+' · '+new Date(x.proposed).toLocaleString()),'No extension requested.')+'<form data-action="extension"><input type="hidden" name="id" value="'+esc(a.id)+'"><label>Requested deadline<input type="datetime-local" name="proposed" required></label><label>Reason<textarea name="reason" required></textarea></label><button class="btn secondary">Request extension</button></form></details>'+
   '<details><summary>Ask the assignment teacher ('+w.questions.filter(q=>q.assignment===a.id).length+')</summary><form data-action="question">'+hidden('assignment',a.id)+'<label>Your question<textarea name="question" required maxlength="1800"></textarea></label><label>Optional attachment<input name="file" type="file"></label><button class="btn secondary">Send question</button></form>'+entries(w.questions.filter(q=>q.assignment===a.id),q=>'<div><p>'+esc(q.question)+'</p><p><strong>Reply:</strong> '+esc(q.reply||'Awaiting response')+'</p></div>','No questions yet.')+'</details>'+
   (a.history.length?'<details><summary>Submission history ('+a.history.length+')</summary>'+entries(a.history,h=>'<div><time>'+esc(new Date(h.submitted).toLocaleString())+'</time><p>'+esc(h.body)+'</p>'+(h.file?'<a target="_blank" rel="noopener" href="/student/api/file?preview=1&id='+encodeURIComponent(h.file)+'">Preview</a> · <a href="/student/api/file?id='+encodeURIComponent(h.file)+'">Download answer file</a>':'')+'</div>','')+'</details>':'')+
   '</article>';
 }).join('')||'<p class="ops-empty">No assignments in this view.</p>';

 const groups=panel('Group collaboration & shared responsibilities',entries(w.groupTasks,g=>{
  const pending=g.offers.some(o=>['offered','accepted'].includes(o.status));
  const offer=g.owner===w.pupil.identifier&&!pending?'<details><summary>Offer task handover</summary><form data-action="group-task">'+hidden('action','offer')+hidden('task',g.id)+'<label>Offer responsibility to<select name="recipient">'+g.members.filter(m=>m.identifier!==g.owner).map(m=>'<option value="'+esc(m.identifier)+'">'+esc(m.name)+'</option>').join('')+'</select></label><label>Work portion<input name="portion" placeholder="e.g. Research slides"></label><label>Reason<textarea name="reason" required></textarea></label><button class="btn secondary">Offer handover</button></form></details>':'';
  const share='<details><summary>Share group material</summary><form data-action="group-task">'+hidden('action','share')+hidden('task',g.id)+'<label>Recipient<select name="recipient">'+g.members.filter(m=>m.identifier!==w.pupil.identifier).map(m=>'<option value="'+esc(m.identifier)+'">'+esc(m.name)+'</option>').join('')+'</select></label><label>Document<input name="answer" type="file" required></label><p>Your supervising teacher can also review shared material.</p><button class="btn secondary">Share file</button></form></details>'+g.files.map(f=>'<div><a href="/student/api/file?id='+encodeURIComponent(f.file)+'">'+esc(f.name)+'</a>'+(f.sender===w.pupil.identifier?' <form style="display:inline" data-action="group-task">'+hidden('action','revoke-file')+hidden('task',g.id)+hidden('id',f.id)+'<button class="btn mini danger">Revoke</button></form>':'')+'</div>').join(' ');
  const notes='<details><summary>Group notes ('+(g.notes?.length||0)+')</summary><form data-action="group-task">'+hidden('action','note')+hidden('task',g.id)+'<label>Note to group<input name="body" required maxlength="1200"></label><button class="btn secondary">Post note</button></form>'+entries(g.notes||[],n=>'<p><strong>'+esc(n.author)+':</strong> '+esc(n.body)+'</p>','No group notes yet.')+'</details>';
  const report='<details><summary>Report concern</summary><form data-action="group-task">'+hidden('action','report')+hidden('task',g.id)+'<label>Describe concern<textarea name="reason" required maxlength="1200"></textarea></label><button class="btn secondary danger">Report to teacher</button></form></details>';
  return '<div><strong>'+esc(g.title)+'</strong><p>'+esc(g.activity+' · Owner: '+(g.members.find(m=>m.identifier===g.owner)?.name??g.owner))+'</p><p>Members: '+esc(g.members.map(m=>m.name).join(', '))+'</p>'+share+offer+g.offers.map(o=>'<p>'+esc(o.reason+' · '+o.status)+(o.clarification?' · Note: '+esc(o.clarification):'')+'</p>'+
   (o.recipient===w.pupil.identifier&&o.status==='offered'?'<form data-action="group-task">'+hidden('task',g.id)+hidden('id',o.id)+'<button class="btn primary" value="accept">Accept</button><button class="btn secondary" value="decline">Decline</button></form><form data-action="group-task">'+hidden('task',g.id)+hidden('id',o.id)+hidden('action','clarify')+'<input name="clarification" placeholder="Ask clarification or propose deadline..."><button class="btn mini">Send note</button></form>':'')+
   (o.sender===w.pupil.identifier&&['offered','accepted'].includes(o.status)?'<form data-action="group-task">'+hidden('task',g.id)+hidden('id',o.id)+hidden('action','cancel-offer')+'<button class="btn mini danger">Cancel offer</button></form>':'')).join('')+notes+report+'</div>';
 },'No shared responsibilities assigned.'));
 const academicList=rows=>entries(rows,r=>'<div><strong>'+esc(r.title)+'</strong> '+tag(r.kind)+'<p>'+esc([r.subject,r.date,r.start+'–'+r.end,r.room].filter(Boolean).join(' · '))+'</p><p>'+esc(r.details)+'</p></div>','No published activities in this view.');
 return panel('Assignments & academic work',filterBar+assignments)+groups+panel('Scheduled academic activities',academicList(w.academicCalendar));
}

function renderSchedule(w){
 const views=['Today','Week','Month','Upcoming','Academic deadlines','Personal study sessions'];
 const viewBar='<div class="student-pill-bar">'+views.map(v=>'<button class="student-pill'+(v===scheduleView?' active':'')+'" data-schedule-view="'+esc(v)+'">'+esc(v)+'</button>').join('')+'</div>';
 const dateForm='<form class="hub-inline" data-action="date"><label>Date<input type="date" name="date" value="'+esc(w.date)+'" required></label><button class="btn secondary">Show date</button><button type="button" class="btn quiet" data-today>Today</button></form>';
 const periodRow=p=>'<div><strong>'+esc(p.subject)+'</strong> '+(p.substituted?tag('Substituted','warn'):'')+(p.roomChanged?tag('Room changed','info'):'')+(p.rescheduled?tag('Rescheduled','warn'):'')+(p.cancelled?tag('Cancelled','alert'):'')+'<p>'+esc(p.start+'–'+p.end+' · '+(p.teacher??'Teacher unavailable')+' · '+(p.room??''))+'</p></div>';
 let body='';
 if(scheduleView==='Today'||scheduleView==='Month'){
  const allDay=[...w.schedule,...(w.cancelledSchedule??[])];
  body=entries(allDay,periodRow,'No classes recorded for this date.');
 }else if(scheduleView==='Upcoming'){
  const upcoming=[...w.academicCalendar.filter(c=>c.date>=w.today).map(c=>({date:c.date,title:c.title,meta:c.kind+' · '+c.subject+' · '+c.start+'–'+c.end,official:true})),...w.consultations.filter(c=>c.status==='confirmed'&&c.date>=w.today).map(c=>({date:c.date,title:'Discussion: '+c.name,meta:c.start+'–'+c.end,official:true})),...w.tasks.filter(t=>!t.completed&&t.date>=w.today).map(t=>({date:t.date,title:'Study: '+t.title,meta:(t.start||'')+(t.end?'–'+t.end:''),official:false}))].sort((a,b)=>a.date.localeCompare(b.date));
  body=entries(upcoming,u=>'<div><strong>'+esc(u.title)+'</strong> '+tag(u.official?'School':'Personal',u.official?'':'info')+'<p>'+esc(u.date+' · '+u.meta)+'</p></div>','No upcoming commitments.');
 }else if(scheduleView==='Academic deadlines'){
  body=entries(w.assignments.filter(a=>!a.submitted),a=>'<div><strong>'+esc(a.title)+'</strong> '+tag(a.kind||'Assignment')+'<p>'+esc(a.subject+' · Due '+new Date(a.due).toLocaleString())+'</p></div>','No pending deadlines.');
 }else if(scheduleView==='Personal study sessions'){
  body=entries(w.tasks.filter(t=>t.date),t=>'<div><strong>'+esc(t.title)+'</strong> '+tag(t.completed?'Done':'Scheduled')+'<p>'+esc(t.date+' '+(t.start||'')+'–'+(t.end||''))+'</p></div>','No scheduled personal study sessions.');
 }else{
  body='<p class="ops-note">Showing schedule for '+esc(w.date)+'. Select any date above to inspect its effective timetable.</p>'+entries([...w.schedule,...(w.cancelledSchedule??[])],periodRow,'No classes recorded for this date.');
 }
 const confirmed=panel('Confirmed teacher discussions',entries(w.consultations.filter(c=>c.status==='confirmed'&&c.date===w.date),c=>esc(c.start+'–'+c.end+' · '+c.name),'No confirmed discussions on this date.'));
 const reminders=panel('Personal reminders','<form class="hub-inline" data-action="reminder">'+hidden('action','add')+'<input name="title" placeholder="Reminder title" required><input type="date" name="date" value="'+esc(w.date)+'" required><input type="time" name="time"><button class="btn secondary">Add reminder</button></form>'+entries(w.reminders,r=>'<div><strong>'+esc(r.title)+'</strong><p>'+esc(r.date+(r.time?' · '+r.time:''))+'</p></div><div class="hub-inline"><form data-action="reminder">'+hidden('action','complete')+hidden('id',r.id)+'<button class="btn mini">'+(r.completed?'Reopen':'Done')+'</button></form><form data-action="reminder">'+hidden('action','delete')+hidden('id',r.id)+'<button class="btn mini danger">Delete</button></form></div>','No personal reminders.'));
 return panel('Unified academic calendar',viewBar+dateForm+body)+confirmed+reminders;
}

function renderPlanner(w){
 const timer=w.timer,elapsed=timer.elapsed+(timer.started?Math.max(0,Date.now()-timer.started):0);
 const planned=timer.planned_ms||1500000,pct=Math.min(100,Math.round(100*elapsed/planned));
 const timerControls='<div class="student-pill-bar">'+
  [25,45,60].map(m=>'<button type="button" class="student-pill" data-timer-preset="'+m+'" data-mode="focus">'+m+'m Focus</button>').join('')+
  [5,15].map(m=>'<button type="button" class="student-pill" data-timer-preset="'+m+'" data-mode="break">'+m+'m Break</button>').join('')+
  '</div>'+
  '<p>'+tag(timer.mode==='break'?'Break':'Focus',timer.mode==='break'?'info':'')+' '+esc(timer.status)+(timer.subject?' · '+esc(timer.subject):'')+(timer.goal?' · Goal: '+esc(timer.goal):'')+'</p>'+
  '<div class="student-timer-display" id="study-elapsed">'+fmtClock(elapsed)+' <small style="font-size:1rem">/ '+fmtClock(planned)+'</small></div>'+
  '<div class="student-progress-track"><div class="student-progress-fill" id="study-bar" style="width:'+pct+'%"></div></div>'+
  '<div class="hub-inline">'+
  (timer.status==='running'?'<button type="button" class="btn secondary" data-timer-action="pause">Pause</button><button type="button" class="btn secondary" data-timer-action="extend">+5m</button><button type="button" class="btn primary" data-timer-action="complete">Complete</button>':
   timer.status==='paused'?'<button type="button" class="btn primary" data-timer-action="resume">Resume</button><button type="button" class="btn secondary" data-timer-action="complete">Complete</button>':
   '<button type="button" class="btn primary" data-timer-action="start">Start focus</button>')+
  (timer.mode==='break'?'<button type="button" class="btn secondary" data-timer-action="skip-break">Skip break</button>':'')+
  '<button type="button" class="btn quiet" data-timer-action="reset">Reset</button>'+
  '</div>'+
  '<details><summary>Customize session & link to subject</summary><form data-action="study-timer">'+hidden('action','configure')+'<div class="hub-fields"><label>Focus minutes<input type="number" name="plannedMinutes" min="1" max="180" value="'+Math.round(planned/60000)+'"></label><label>Subject<select name="subject"><option value="">General</option>'+w.subjects.map(s=>'<option value="'+esc(s.subject)+'"'+(timer.subject===s.subject?' selected':'')+'>'+esc(s.subject)+'</option>').join('')+'</select></label><label>Personal goal<input name="goal" value="'+esc(timer.goal??'')+'" placeholder="e.g. Finish Ch. 4 exercises"></label></div><button class="btn secondary">Save timer settings</button></form></details>';
 const timerPanel=panel('Study timer',timerControls);
 const addTaskForm='<form data-action="study-task">'+hidden('action','add')+'<div class="hub-fields"><label>Study task<input name="title" required maxlength="200" placeholder="e.g. Revise algebraic equations"></label><label>Subject<select name="subject"><option value="">General</option>'+w.subjects.map(s=>'<option value="'+esc(s.subject)+'">'+esc(s.subject)+'</option>').join('')+'</select></label><label>Date<input type="date" name="date" value="'+esc(w.today)+'"></label><label>Start<input type="time" name="start"></label><label>End<input type="time" name="end"></label></div><button class="btn primary">Add study task</button></form>';
 const tasksPanel=panel('My study tasks',addTaskForm+entries(w.tasks,r=>'<div><strong>'+esc(r.title)+'</strong>'+(r.subject?' '+tag(r.subject):'')+(r.completed?' '+tag('Completed'):'')+(r.date?'<p>'+esc(r.date+(r.start?' '+r.start+'–'+r.end:''))+'</p>':'')+'</div><div class="hub-inline">'+(r.completed?'<form data-action="study-task">'+hidden('action','reopen')+hidden('id',r.id)+'<button class="btn mini">Reopen</button></form>':'<form data-action="study-task">'+hidden('action','complete')+hidden('id',r.id)+'<button class="btn secondary">Complete</button></form>')+'<form data-action="study-task">'+hidden('action','delete')+hidden('id',r.id)+'<button class="btn mini danger">Delete</button></form></div>','No study tasks yet.'));
 const exams=panel('Examination preparation',entries(w.academicCalendar.filter(r=>r.kind==='Examination'&&r.date>=w.today),r=>{
  const days=Math.max(0,Math.ceil((Date.parse(r.date)-Date.parse(w.today))/86400000));
  return '<div><strong>'+esc(r.title)+'</strong> '+tag(days+' days left',days<=3?'warn':'')+'<p>'+esc(r.subject+' · '+r.date+' '+r.start+'–'+r.end)+'</p><p>'+esc(r.details)+'</p></div>';
 },'No upcoming examinations scheduled.'));
 const action=(command,label)=>'<button type="button" class="btn secondary" data-command="'+esc(command)+'">'+esc(label)+'</button>';
 const planPanel=panel('Academic & revision plans','<p>Request a plan based on your school records. Review the proposed tasks before adding them to your planner.</p><div class="hub-inline">'+['performance','recovery','revision'].map(k=>action('Request a '+k+' plan','Request '+k+' plan')).join('')+'</div>'+entries(w.plans,p=>'<div><strong>'+esc(p.kind)+' plan · '+esc(p.status)+'</strong><p>'+esc(p.summary||'Waiting for your study plan.')+'</p><details><summary>Academic records used</summary>'+entries(p.evidence,r=>esc(Object.values(r).join(' · ')),'')+'</details><ul>'+(p.tasks||[]).map(t=>'<li>'+esc(t)+'</li>').join('')+'</ul>'+(p.status==='proposed'?'<button class="btn primary" data-review-plan="'+esc(p.id)+'">Review study plan</button>':'')+'</div>','No plans requested.'));
 const history=panel('Completed study sessions',entries(w.focusHistory,r=>'<div><strong>'+esc((r.mode==='break'?'Break':'Focus')+(r.subject?' · '+r.subject:''))+'</strong><p>'+esc(new Date(r.finished).toLocaleString()+' · '+Math.floor(r.elapsed/60000)+' min '+Math.floor(r.elapsed/1000)%60+' sec')+'</p></div>','No finished sessions.'));
 return timerPanel+tasksPanel+exams+planPanel+history;
}

function renderProgress(w){
 const att=attendanceStats(w);
 const attSummary=panel('Attendance overview',att.denom?'<p><strong>'+att.pct+'%</strong> attended ('+att.present+' present, '+att.late+' late, '+att.absent+' absent, '+att.excused+' excused).</p>'+(att.consecutive>1?'<p>Consecutive absent days: <strong>'+att.consecutive+'</strong></p>':'')+'<p class="ops-note">Holidays and unrecorded periods are excluded.</p>'+entries([...att.bySubj.entries()],([sub,c])=>'<strong>'+esc(sub)+'</strong><span>'+esc(c.present+' present · '+c.absent+' absent · '+c.late+' late · '+c.excused+' excused')+'</span>',''):'<p class="ops-empty">No present, late or absent entries available.</p>');
 const allMarks=[...w.marks.map(m=>({subject:m.subject,title:m.assessment,score:m.score,total:m.total,id:m.identifier,canQuery:true})),...w.assignments.filter(a=>a.score!=null).map(a=>({subject:a.subject,title:a.title,score:a.score,total:a.maximum,id:a.id,canQuery:false}))];
 const subjAvg=new Map();
 for(const m of allMarks){const pct=m.total?100*m.score/m.total:0;const list=subjAvg.get(m.subject)??[];list.push(pct);subjAvg.set(m.subject,list);}
 const avgPanel=panel('Subject-wise performance',subjAvg.size?entries([...subjAvg.entries()],([sub,vals])=>{const avg=Math.round(vals.reduce((a,b)=>a+b,0)/vals.length);return '<div style="flex:1"><strong>'+esc(sub)+' · '+avg+'%</strong><div class="student-progress-track"><div class="student-progress-fill" style="width:'+avg+'%"></div></div></div>';},''):'<p class="ops-empty">No released marks yet.</p>');
 const obsPanel=panel('Performance insights',entries(w.observations,o=>'<div><strong>'+esc(o.subject+(o.assessment?' · '+o.assessment:''))+'</strong> '+tag(o.status)+'<p>'+esc(o.observed_change)+'</p><p class="ops-note"><em>Evidence limitations:</em> '+esc(o.evidence_limitations)+'</p>'+(o.suggested_actions?.length?'<ul>'+o.suggested_actions.map(a=>'<li>'+esc(a)+'</li>').join('')+'</ul>':'')+(o.status==='new'?'<div class="hub-inline"><form data-action="observation">'+hidden('id',o.id)+hidden('action','acknowledge')+'<button class="btn primary">Acknowledge</button></form><form data-action="observation">'+hidden('id',o.id)+hidden('action','dismiss')+'<button class="btn secondary">Dismiss</button></form></div>':'')+'</div>','No external performance observations yet.'));
 const recordQuestion=(verb,ref,label)=>'<details><summary>'+esc(label)+'</summary><form data-action="record-question"><input type="hidden" name="prefix" value="'+esc(verb+' '+ref)+'"><label>Message to the principal<textarea name="message" required maxlength="1800"></textarea></label><button class="btn secondary">Send request</button></form></details>';
 return attSummary+avgPanel+obsPanel+
  panel('Approved assessment marks',entries(w.marks,r=>esc(r.subject+' · '+r.assessment+' · '+r.score+' / '+r.total)+recordQuestion('query mark',r.identifier,'Ask about this mark'),'No approved assessment marks.'))+
  panel('Period attendance',entries(w.attendance,r=>esc(r.date+' · '+r.period+' · '+r.status)+recordQuestion('correct attendance',r.date+' '+r.period,'Request correction'),'No period attendance recorded.'))+
  panel('Imported attendance',entries(w.importedAttendance,r=>esc(r.date+' · '+r.period+' · '+r.status)+recordQuestion('correct attendance',r.date+' '+r.period,'Request correction'),'No imported attendance.'));
}

function renderTeachersAndRequests(w){
 const avail=panel('Subject teachers & availability',entries(w.availability,r=>'<div><strong>'+esc(r.name)+'</strong><p>'+esc(r.subject+(r.classroom?' · Room '+r.classroom:''))+'</p></div>'+tag(r.status,r.status.includes('On leave')?'alert':r.status.includes('Available')?'':'warn'),'No assigned teachers.'));
 const proposeSlot=w.availability.length?'<details><summary>Request custom discussion time</summary><form data-action="consultation">'+hidden('action','propose')+'<div class="hub-fields"><label>Teacher<select name="teacher">'+w.availability.map(t=>'<option value="'+esc(t.identifier)+'">'+esc(t.name+' ('+t.subject+')')+'</option>').join('')+'</select></label><label>Subject<input name="subject" placeholder="Subject"></label><label>Date<input type="date" name="date" value="'+esc(w.today)+'" required></label><label>Start<input type="time" name="start" required></label><label>End<input type="time" name="end" required></label></div><label>Reason for discussion<textarea name="reason" required maxlength="1200"></textarea></label><label>Optional attachment<input name="file" type="file"></label><button class="btn primary">Send appointment request</button></form></details>':'';
 const meetings=panel('Academic consultations',proposeSlot+entries(w.consultations,c=>'<div><strong>'+esc(c.name)+'</strong><p>'+esc(c.date+' · '+c.start+'–'+c.end+' · '+c.status)+(c.alt_date?' · Proposed alternative: '+c.alt_date+' '+c.alt_start+'–'+c.alt_end:'')+'</p>'+(c.status==='alternative-proposed'?'<form data-action="consultation">'+hidden('id',c.id)+hidden('action','accept-alternative')+'<button class="btn primary">Accept alternative time</button></form>':'')+(['open','requested','confirmed','alternative-proposed'].includes(c.status)?'<form data-action="consultation"><input type="hidden" name="id" value="'+esc(c.id)+'"><input type="hidden" name="action" value="'+(c.status==='open'?'request':'cancel')+'">'+(c.status==='open'?'<label>Discussion topic<textarea name="reason" required></textarea></label>':'')+'<button class="btn secondary">'+(c.status==='open'?'Request appointment':'Cancel appointment')+'</button></form>':'')+'</div>','Your teachers have no published consultation times.'));
 const askForm=w.availability.length?'<details><summary>Ask a subject teacher</summary><form data-action="question"><div class="hub-fields"><label>Teacher<select name="teacher">'+w.availability.map(t=>'<option value="'+esc(t.identifier)+'">'+esc(t.name+' ('+t.subject+')')+'</option>').join('')+'</select></label><label>Subject<input name="subject" placeholder="e.g. Mathematics"></label></div><label>Your academic question<textarea name="question" required maxlength="1800"></textarea></label><label>Optional attachment<input name="file" type="file"></label><button class="btn primary">Submit question</button></form></details>':'';
 const questions=panel('My academic questions',askForm+entries(w.questions,r=>'<div><strong>'+esc(r.title)+'</strong> '+tag(r.status||'open')+'<p>'+esc(r.question)+'</p><p><strong>Reply:</strong> '+esc(r.reply||'Awaiting teacher response')+'</p>'+(r.follow_up?'<p><strong>Follow-up:</strong> '+esc(r.follow_up)+'</p>':'')+(r.reply&&!r.follow_up?'<form data-action="question">'+hidden('id',r.id)+'<label>Follow-up question<input name="followUp" required maxlength="1800"></label><button class="btn mini">Send follow-up</button></form>':'')+'</div>','No academic questions yet.'));
 const reqStatuses=['All','submitted','completed','accepted','rejected','cancelled'];
 const reqPills='<div class="student-pill-bar">'+reqStatuses.map(s=>'<button class="student-pill'+(s===requestFilter?' active':'')+'" data-req-filter="'+esc(s)+'">'+esc(s)+'</button>').join('')+'</div>';
 const filteredReqs=w.requests.filter(r=>requestFilter==='All'||(r.status||'submitted')===requestFilter);
 const requestList=panel('Unified student request center',reqPills+'<details><summary>Submit new request or report absence</summary><form data-action="request"><div class="hub-fields"><label>Request type<select name="kind"><option value="report absence">Report absence</option><option value="leave request">Leave request</option><option value="academic support">Academic support</option><option value="resource problem">Resource problem</option><option value="seminar rescheduling">Seminar rescheduling</option><option value="receipt request">Receipt request</option></select></label><label>Reference / Date<input name="reference" value="'+esc(w.today)+'" required></label><label>End date (if multi-day)<input type="date" name="endDate"></label></div><label>Details<textarea name="message" required maxlength="1800"></textarea></label><label>Supporting document<input name="file" type="file"></label><button class="btn primary">Submit request</button></form></details>'+entries(filteredReqs,r=>'<div><strong>'+esc(r.kind+' · '+r.reference)+'</strong> '+tag(r.status||(r.resolved?'completed':'submitted'))+'<p>'+esc(r.message)+'</p><p>'+esc(r.reply||'Awaiting review')+'</p>'+(r.attachment?'<a href="/student/api/file?id='+encodeURIComponent(r.attachment)+'">View attachment</a>':'')+'</div>'+(!r.resolved&&r.status!=='cancelled'?'<form data-action="request">'+hidden('action','cancel')+hidden('id',r.id)+'<button class="btn mini danger">Cancel</button></form>':''),'No requests in this view.'));
 return avail+meetings+questions+requestList;
}

function renderRecords(w){
 const profile=panel('Student profile & enrollment','<p><strong>Name:</strong> '+esc(w.pupil.name)+'</p><p><strong>Identifier:</strong> '+esc(w.pupil.identifier)+'</p><p><strong>Class & Section:</strong> '+esc(w.pupil.class+' '+w.pupil.section)+'</p>'+(w.pupil.enrolled?'<p><strong>Enrolled:</strong> '+esc(w.pupil.enrolled)+'</p>':'')+(w.pupil.guardian?'<p><strong>Guardian:</strong> '+esc(w.pupil.guardian)+'</p>':''));
 const recordQuestion=(verb,ref,label)=>'<details><summary>'+esc(label)+'</summary><form data-action="record-question"><input type="hidden" name="prefix" value="'+esc(verb+' '+ref)+'"><label>Message to the principal<textarea name="message" required maxlength="1800"></textarea></label><button class="btn secondary">Send request</button></form></details>';
 const fees=panel('My fee records',entries(w.fees,r=>'<div><strong>'+esc(r.date+' · '+r.currency+' '+r.amount)+'</strong> '+tag(r.status)+'</div><div class="hub-inline"><a class="btn mini" href="/student/api/receipt?id='+encodeURIComponent(r.identifier)+'">Download receipt</a>'+recordQuestion('query fee',r.identifier,'Ask about this fee')+'</div>','No approved fee records.'));
 const docs=panel('My uploaded documents','<form data-action="upload"><div class="student-drop"><label>Upload academic document (up to 5 MB)<input name="file" type="file" required></label></div><button class="btn secondary">Upload document</button></form>'+entries(w.documents,d=>'<div><strong>'+esc(d.name)+'</strong><p>'+esc(new Date(d.created).toLocaleString())+'</p></div><div><a target="_blank" rel="noopener" href="/student/api/file?preview=1&id='+encodeURIComponent(d.id)+'">Preview</a> · <a href="/student/api/file?id='+encodeURIComponent(d.id)+'">Download</a></div>','No uploaded documents yet.'));
 return profile+fees+docs;
}

function renderDrawer(w){
 if(!notifOpen)return '';
 const unread=w.notices.filter(n=>!n.seen);
 const visible=w.notices.filter(n=>notifFilter==='All'||(notifFilter==='Unread'&&!n.seen)||(notifFilter==='Urgent'&&urgentKinds.has(n.kind)));
 const prefs='<details><summary>Notification preferences</summary><form data-action="notification-preferences"><label class="hub-check"><input type="checkbox" name="muteMaterial" '+(w.mutedKinds?.includes('learning-material')?'checked':'')+'> Mute non-urgent learning material notices</label><label class="hub-check"><input type="checkbox" name="muteReminder" '+(w.mutedKinds?.includes('study-reminder')?'checked':'')+'> Mute study session reminders</label><p class="ops-note">Institutionally required urgent notices (timetable changes, exams, deadlines) are always preserved.</p><button class="btn mini">Save preferences</button></form></details>';
 return '<aside class="student-drawer" aria-label="Notification center"><div class="student-drawer-head"><h2>Notifications ('+unread.length+' unread)</h2><button class="btn quiet" data-notifications>Close</button></div>'+
  '<div class="student-pill-bar">'+['All','Unread','Urgent'].map(f=>'<button class="student-pill'+(f===notifFilter?' active':'')+'" data-notif-filter="'+esc(f)+'">'+esc(f)+'</button>').join('')+'<button class="btn mini" data-ack-all>Mark all read</button></div>'+
  prefs+
  entries(visible,n=>'<div><p>'+esc(n.body)+'</p><small>'+esc(n.kind+' · '+new Date(n.created).toLocaleString())+'</small></div><div class="hub-inline"><button class="btn mini" data-alert="'+esc(n.id)+'" data-target="'+esc(noticeTarget(n))+'">Open</button>'+(n.seen?'':'<button class="btn mini" data-ack="'+esc(n.id)+'">Read</button>')+'</div>','No notifications in this view.')+'</aside>';
}

function draw(){
 if(!workspace)return login();
 const w=workspace;
 const unreadCount=w.notices.filter(n=>!n.seen).length;
 const intro='<header class="hub-head"><div><h1>My academics</h1><p>'+esc(w.pupil.name+' · '+w.pupil.class+w.pupil.section+' · '+w.school)+'</p><p id="student-connection">'+(connected?'Connected to school':'Reconnecting…')+'</p></div><div class="student-head-actions"><button class="btn secondary" data-notifications>Notifications'+(unreadCount?' <span class="student-badge-count">'+unreadCount+'</span>':'')+'</button><button class="btn secondary" data-signout>Sign out</button></div></header>';
 const sections={Home:renderHome(w),'My Learning':renderLearning(w),'My Work':renderWork(w),'My Schedule':renderSchedule(w),'Study Planner':renderPlanner(w),'My Progress':renderProgress(w),'Teachers & Requests':renderTeachersAndRequests(w),'My Records':renderRecords(w)};
 const plannerNotice=w.plannerConfigured?'The school planning service handles free-form requests.':w.localPlannerConfigured?'Ask for a revision, performance, or recovery plan, or tell the assistant to start or pause a focus timer. ClassWeave sends only school-related keywords to Gemini.':'Direct commands are available. Free-form requests require a configured Gemini key.';
 const assistant=chat?'<aside class="teacher-chat" aria-label="Student assistant">'+panel('Student assistant','<button data-chat class="btn quiet">Close</button><p>Try “Show my marks”, “Add task: Review fractions”, “Start study timer”, or “Ask about Assignment title: Which chapters are covered?”</p><p>'+esc(plannerNotice)+'</p><form data-action="command"><label>Your request<textarea name="request" maxlength="2400" required>'+esc(commandText)+'</textarea></label><button class="btn primary">Run request</button></form><p role="status">'+esc(commandReply)+'</p>'+entries(w.commandHistory,r=>'<div><strong>'+esc(r.request)+'</strong><p>'+esc(r.result||r.status)+'</p>'+(r.status==='queued'?'<form data-action="cancel-command">'+hidden('id',r.id)+'<button class="btn secondary">Cancel request</button></form>':'')+'</div>',''))+'</aside>':'';
 app.innerHTML='<div class="hub student-space">'+intro+'<nav class="hub-tabs" aria-label="Student workspace">'+pages.map(item=>'<button data-page="'+item+'" class="btn '+(item===page?'primary':'quiet')+'">'+esc(item)+'</button>').join('')+'</nav><main class="hub-content">'+sections[page]+'</main><button class="btn primary teacher-chat-launch" data-chat>Assistant</button>'+assistant+renderDrawer(w)+'</div>';

 const urgent=w.notices.find(n=>!n.seen&&urgentKinds.has(n.kind)&&!deferredAlerts.has(n.id));
 if(urgent&&!chat&&!notifOpen&&page!==noticeTarget(urgent)){
  app.insertAdjacentHTML('beforeend','<aside class="classweave-task-pop" aria-label="Academic update"><h2>Academic update</h2><p>'+esc(urgent.body)+'</p><div class="hub-inline"><button class="btn primary" data-alert="'+esc(urgent.id)+'" data-target="'+esc(noticeTarget(urgent))+'">View details</button><button class="btn secondary" data-ack="'+esc(urgent.id)+'">Acknowledge</button><button class="btn quiet" data-alert-later="'+esc(urgent.id)+'">Later</button></div></aside>');return;
 }
 const pending=w.assignments.find(item=>!item.accepted&&!item.submitted&&!deferredAssignments.has(item.id));
 if(pending&&!chat&&!notifOpen&&page==='Home')app.insertAdjacentHTML('beforeend','<aside class="classweave-task-pop" aria-label="New assignment"><p>New assignment · '+esc(pending.subject)+'</p><h2>'+esc(pending.title)+'</h2><p class="ops-note">'+esc(pending.instructions)+'</p><div class="hub-inline">'+acceptAssignmentButton(pending.id)+'<button class="btn secondary" data-assignment-later="'+esc(pending.id)+'">Review later</button></div></aside>');
}

async function refresh(force=false){
 try{
  const next=await api('workspace'+(date?'?date='+encodeURIComponent(date):''));
  const changed=JSON.stringify(next)!==JSON.stringify(workspace)||!connected;
  workspace=next;connected=true;
  pendingDraw ||= changed;
  if(force||pendingDraw&&!document.activeElement?.closest('form')){pendingDraw=false;draw();}
  else if(document.querySelector('#student-connection'))document.querySelector('#student-connection').textContent='Connected to school';
 }catch(err){
  if(err.status===401){workspace=null;commandText='';commandReply='';chat=false;notifOpen=false;page='Home';login();}
  else {connected=false;if(document.querySelector('#student-connection'))document.querySelector('#student-connection').textContent='Reconnecting…';if(force)say(err.message);}
 }
}

app.addEventListener('dragover',ev=>{const drop=ev.target.closest('.student-drop');if(drop){ev.preventDefault();drop.classList.add('dragover');}});
app.addEventListener('dragleave',ev=>{const drop=ev.target.closest('.student-drop');if(drop)drop.classList.remove('dragover');});
app.addEventListener('drop',ev=>{
 const drop=ev.target.closest('.student-drop');if(!drop)return;
 ev.preventDefault();drop.classList.remove('dragover');
 const input=drop.querySelector('input[type="file"]');
 if(input&&ev.dataTransfer?.files?.length){input.files=ev.dataTransfer.files;say('Selected '+ev.dataTransfer.files[0].name);}
});

app.addEventListener('submit',async ev=>{
 ev.preventDefault();if(busy)return;busy=true;
 const form=ev.target,data=Object.fromEntries(new FormData(form)),action=form.dataset.action;
 try{
  if(action==='extension')data.proposed=new Date(data.proposed).toISOString();
  if(action==='record-question'||action==='absence'){await runCommand((action==='absence'?'Report absence '+data.date:data.prefix)+': '+data.message);return;}
  if(action==='group-task'&&!data.action)data.action=ev.submitter?.value;
  if(action==='notification-preferences'){
   const muted=[];
   if(form.querySelector('[name="muteMaterial"]')?.checked)muted.push('learning-material');
   if(form.querySelector('[name="muteReminder"]')?.checked)muted.push('study-reminder');
   await api('notification-preferences',{mutedKinds:muted});await refresh(true);say('Notification preferences saved.');return;
  }
  if(action==='submit'||action==='group-task'&&data.action==='share'||action==='question'||action==='request'||action==='upload'||(action==='consultation'&&['request','propose'].includes(data.action))){
   const file=data.answer||data.file;delete data.answer;delete data.file;
   const draft=ev.submitter?.value==='draft';
   if(draft&&file?.size)throw Error('Save written work separately, or submit to include the selected file.');
   if(file?.size)data.file=await readFileAsBase64(file);
   await api(draft?'draft':action,data);await refresh(true);
   say(draft?'Draft saved.':action==='upload'?'Document uploaded.':action==='group-task'?'File shared.':action==='submit'?'Work submitted.':'Saved.');return;
  }
  if(action==='command'){await runCommand(data.request);return;}
  if(action==='date'){date=data.date;await refresh(true);return;}
  if(action==='join')data.invite=invite;
  await api(action,data);if(action==='join')invite='';await refresh(true);say(action==='login'?'Signed in.':'Saved.');
 }catch(error){
  const alert=form.querySelector('#student-login-error');
  if(alert){alert.hidden=false;alert.textContent=error.message;}
  else say(error.message);
 }finally{busy=false;}
});

async function runCommand(request){
 const response=await api('command',{request});page=response.page;commandReply=response.message;commandText='';await refresh(true);say(response.message);
 if(response.page==='Study Planner'&&response.id)await reviewStudyPlan(response.id);
}
async function reviewStudyPlan(id){
 const plan=workspace?.plans.find(item=>item.id===id&&item.status==='proposed');
 if(!plan)return;
 const choice=await reviewDialog({title:'Review '+plan.kind+' study plan',details:[plan.summary],items:plan.tasks,confirm:'Add study tasks',decline:'Decline plan'});
 if(!['accept','decline'].includes(choice))return;
 await api('review-plan',{id,action:choice});
 await refresh(true);
 say(choice==='accept'?'Study tasks added.':'Plan declined.');
}

app.addEventListener('change',ev=>{if(ev.target.matches('[data-work-filter]')){workFilter=ev.target.value;draw();}});
app.addEventListener('input',ev=>{if(ev.target.matches('[data-resource-search]')){const q=ev.target.value.trim().toLowerCase();for(const item of app.querySelectorAll('[data-resource]'))item.parentElement.hidden=!item.textContent.toLowerCase().includes(q);}if(ev.target.name==='request')commandText=ev.target.value;});

app.addEventListener('click',async ev=>{
 const btn=ev.target.closest('button');if(!btn)return;
 if(btn.hasAttribute('data-student-password')){
  const input=btn.form.elements.password;
  const visible=input.type==='password';
  input.type=visible?'text':'password';
  btn.textContent=visible?'Hide password':'Show password';
  btn.setAttribute('aria-pressed',String(visible));
  return;
 }
 try{
  if(btn.dataset.alertLater){deferredAlerts.add(btn.dataset.alertLater);draw();return;}
  if(btn.dataset.alert){await api('ack',{id:btn.dataset.alert});page=btn.dataset.target;notifOpen=false;await refresh(true);return;}
  if(btn.dataset.ackAll){await api('ack-all',{});await refresh(true);return;}
  if('notifications'in btn.dataset){notifOpen=!notifOpen;draw();return;}
  if(btn.dataset.notifFilter){notifFilter=btn.dataset.notifFilter;draw();return;}
  if(btn.dataset.workPill){workFilter=btn.dataset.workPill;draw();return;}
  if(btn.dataset.subjectFilter){subjectFilter=btn.dataset.subjectFilter;draw();return;}
  if(btn.dataset.scheduleView){scheduleView=btn.dataset.scheduleView;draw();return;}
  if(btn.dataset.reqFilter){requestFilter=btn.dataset.reqFilter;draw();return;}
  if('today'in btn.dataset){page='My Schedule';scheduleView='Today';date='';await refresh(true);return;}
  if(btn.dataset.page){page=btn.dataset.page;notifOpen=false;draw();return;}
  if('chat'in btn.dataset){chat=!chat;draw();app.querySelector(chat?'[name="request"]':'.teacher-chat-launch')?.focus();return;}
  if(btn.dataset.timerPreset){if(busy)return;busy=true;try{await api('study-timer',{action:'configure',mode:btn.dataset.mode,plannedMinutes:Number(btn.dataset.timerPreset)});await refresh(true);}finally{busy=false;}return;}
  if(btn.dataset.timerAction){if(busy)return;busy=true;try{await api('study-timer',{action:btn.dataset.timerAction});await refresh(true);say('Study timer updated.');}finally{busy=false;}return;}
  if(btn.dataset.reviewPlan){if(busy)return;busy=true;try{await reviewStudyPlan(btn.dataset.reviewPlan);}finally{busy=false;}return;}
  if(btn.dataset.command){if(busy)return;busy=true;try{await runCommand(btn.dataset.command);}finally{busy=false;}return;}
  if(btn.dataset.assignmentLater){deferredAssignments.add(btn.dataset.assignmentLater);draw();return;}
  if(btn.dataset.acceptAssignment){await api('accept-assignment',{id:btn.dataset.acceptAssignment});await refresh(true);say('Assignment accepted.');return;}
  if(btn.dataset.copyText!==undefined){
   try{await navigator.clipboard.writeText(btn.dataset.copyText);say('Copied to clipboard.');}
   catch{say('Copy failed — select and copy manually.');}
   return;
  }
  if(btn.dataset.useDemo!==undefined){
   const acc=demoAccounts[Number(btn.dataset.useDemo)];
   const formNode=app.querySelector('#student-login-form');
   if(acc&&formNode){
    formNode.elements.email.value=acc.email;
    formNode.elements.password.value=acc.password;
    const err=formNode.querySelector('#student-login-error');if(err)err.hidden=true;
    say('Demo credentials filled for '+acc.label+'.');
   }
   return;
  }
  if(btn.dataset.demoLogin!==undefined){
   const acc=demoAccounts[Number(btn.dataset.demoLogin)];
   if(acc){
    if(busy)return;busy=true;
    try{await api('login',{email:acc.email,password:acc.password});await refresh(true);}
    catch(err){const alert=app.querySelector('#student-login-error');if(alert){alert.hidden=false;alert.textContent=err.message;}else say(err.message);}
    finally{busy=false;}
   }
   return;
  }
  if('signout'in btn.dataset){await api('logout',{});workspace=null;login();}
  if(btn.dataset.ack){await api('ack',{id:btn.dataset.ack});await refresh(true);}
 }catch(error){say(error.message);}
});

async function initStudent(){
 if(invite){login();return;}
 try{
  const status=await api('status');
  demoMode=Boolean(status.demoMode);
  demoAccounts=status.demoAccounts||[];
  if(status.authenticated)await refresh(true);
  else login();
 }catch{await refresh(true);}
}
void initStudent();
setInterval(()=>{if(workspace&&!busy)void refresh();},1800);

let notifiedCompletion=false;
setInterval(()=>{
 const output=document.querySelector('#study-elapsed'),bar=document.querySelector('#study-bar'),timer=workspace?.timer;
 if(output&&timer?.started){
  const ms=timer.elapsed+Math.max(0,Date.now()-timer.started),planned=timer.planned_ms||1500000;
  output.innerHTML=fmtClock(ms)+' <small style="font-size:1rem">/ '+fmtClock(planned)+'</small>';
  if(bar)bar.style.width=Math.min(100,Math.round(100*ms/planned))+'%';
  if(ms>=planned&&!notifiedCompletion){notifiedCompletion=true;say('Study session target reached!');}
 }else notifiedCompletion=false;
},500);
