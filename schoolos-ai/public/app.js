import {reviewDialog} from '/review-dialog.js';
import {agentPage} from '/agents.js';
import {schoolPages} from '/school.js';
import {createParentPortal, encodeAttachment} from '/parent.js';
import {familyPage} from '/family.js';
import {renderSignIn} from '/sign-in.js';
const $=s=>document.querySelector(s);
const parentEntry=location.pathname==='/parent/';
if(parentEntry)document.title='Parent sign-in | ClassWeave';
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const paths={home:'M3 11l9-8 9 8v9H3z M9 20v-7h6v7',case:'M4 6h6l2 2h8v12H4z M8 12h8m-8 4h6',calendar:'M4 6h16v14H4z M4 10h16M8 3v5m8-5v5',people:'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 21v-2a8 5 0 0 1 16 0v2',heart:'M20 5a5 5 0 0 0-8 2 5 5 0 0 0-8-2c-4 4 0 8 8 15 8-7 12-11 8-15z',clock:'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M12 6v6l4 2',plus:'M12 5v14M5 12h14',check:'M5 12l4 4L19 6',open:'M8 5l7 7-7 7',book:'M4 4h6l2 2 2-2h6v15h-6l-2 2-2-2H4z',school:'M3 20h18M5 20V10l7-6 7 6v10M9 20v-5h6v5M12 4V2',mail:'M3 5h18v14H3z M3 6l9 7 9-7'};
Object.assign(paths,{
 chart:'M4 19h16M6 15l4-5 4 3 5-7M16 6h3v3',wallet:'M20 8V6H5a2 2 0 0 0 0 4h15v10H5a2 2 0 0 1-2-2V8m17 5h-5v4h5m-3-2h.01',
 bus:'M4 17V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v11H4zm0-6h16M6 17v3m12-3v3M7 14h.01M17 14h.01',
 message:'M4 5h16v11H9l-5 4z M8 9h8m-8 3h5',bell:'M6 9a6 6 0 0 1 12 0c0 6 3 7 3 8H3c0-1 3-2 3-8zM10 21h4',
 sparkle:'M11 3l2.2 6.3L20 12l-6.8 2.2L11 21l-2.2-6.8L2 12l6.8-2.7zM19 2v5m-2.5-2.5h5',
 file:'M6 3h8l4 4v14H6zm8 0v5h4M9 12h6m-6 4h6',gear:'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10l2 2M19 5l-2 2M7 17l-2 2',
 panel:'M3 5h18v14H3zM8 5v14m8-10-3 3 3 3','arrow-up-right':'M7 17 17 7M8 7h9v9',
 send:'M3 4l18 8-18 8 3-8zm3 8h15',down:'m6 9 6 6 6-6',
 logout:'M11 4H5v16h6m4-4 4-4-4-4m4 4H9', download:'M12 3v12m-4-4 4 4 4-4M5 17v4h14v-4', menu:'M4 6h16M4 12h16M4 18h16'
});
const icon=(key,size=19)=>'<svg width="'+size+'" height="'+size+'" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[key]+'"/></svg>';
const roles={coordinator:'Coordinator',principal:'Principal',teacher:'Teacher · Rohan Shah',parent:'Parent'};
const navs=[['overview','home','Overview'],['cases','case','Coverage cases'],['timetable','calendar','Timetable'],['staff','people','Staff & leave'],['support','heart','Student support']];
let newCase=false;
let agentData=null, agentRun=null, polling=false, pendingReview=null;
let csrf='', parentDemo=false, demoPasswords={}, familyData=null, familyType='examination';
let role=null,page='overview',workspace,selected=null,busy=false,tab='plan',student=null,chatOpen=false,chat=[];
const school=()=>schoolPages(workspace,role,esc,pill,headline);
const staff=()=>role==='coordinator'||role==='principal';
const someCase=()=>workspace.cases.find(item=>item.id===selected)||workspace.cases[0];
const teacherName=id=>workspace.people.find(p=>p.id===id)?.name||'Unassigned';
const period=id=>someCase()?.periods?.find(p=>p.id===id)??workspace.coveragePeriods.find(p=>p.id===id)??workspace.timetable.find(p=>p.id===id);
const labels={proposed:'Proposed',awaiting:'Awaiting reply',accepted:'Accepted',declined:'Declined',covered:'Verified',escalated:'Escalated'};
const status=item=>item.closed?'Closed':item.plan?.approved?'Monitoring':'Needs approval';
const pill=(text,kind='')=>'<span class="pill '+kind+'">'+esc(text)+'</span>';
const button=(title,attrs='',type='secondary')=>'<button class="btn '+type+'" '+attrs+'>'+title+'</button>';
const empty=(title,detail)=>'<div class="empty"><strong>'+title+'</strong><p>'+detail+'</p></div>';
const headline=(label,title,description='',actions='')=>'<section class="intro"><div><div class="eyebrow">'+label+'</div><h1>'+title+'</h1>'+(description?'<p>'+description+'</p>':'')+'</div>'+actions+'</section>';
async function api(path,body){
 const res=await fetch('/api/'+path,{headers:{'Content-Type':'application/json',...(csrf?{'X-CSRF-Token':csrf}:{})},...(body?{method:'POST',body:JSON.stringify(body)}:{})});
 const data=await res.json();if(!res.ok){const error=Error(data.error);error.status=res.status;throw error;}return data;
}
async function refresh(){
 workspace=await api('workspace'+(page==='timetable'&&shownDate?'?date='+encodeURIComponent(shownDate):''));
 if(role!==workspace.role){role=workspace.role;page='overview';}
 if(page==='family')familyData=await api('family');
 render();
}
async function startSession(identity){
 const address=new URL(location.href);
 if(address.searchParams.has('signin')){
  address.searchParams.delete('signin');
  history.replaceState(null,'',address);
 }
 csrf=identity.csrf;
 role=identity.role;
 page='overview';
 if(role==='parent')return parentPortal.start(identity);
 return refresh();
}
function toast(message){$('#notice').textContent=message;$('#notice').classList.add('visible');clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('#notice').classList.remove('visible'),4200);}
const parentPortal=createParentPortal({api,esc,icon,toast,onSignOut:login,onExpired:login});
const modules=[...navs.slice(0,1),['students','people','Students'],['attendance','check','Attendance'],['academics','book','Academics'],['assignments','case','Assignments'],...navs.slice(2,4),navs[1],navs[4],['evidence','book','Evidence center'],['activity','clock','Activity timeline'],['agents','case','Agent activity'],['family','message','Family inbox'],['updates','mail','Notifications'],['settings','people','Settings']];
const allowed=()=>modules.filter(([id])=>staff()||role==='teacher'&&!['support','evidence','activity','agents'].includes(id));
function navigation(){
 $('#sidebar').innerHTML='<a href="#" class="brand" data-page="overview"><span class="brand-icon">'+icon('school',23)+'</span><span>SchoolPulse <b>AI</b><small>School operations</small></span></a><div class="school"><span class="school-icon">A</span><div><strong>Arbor Valley School</strong><small>Bengaluru campus</small></div></div><div class="navlabel">WORKSPACE</div><nav>'+allowed().map(([id,symbol,title])=>'<button data-page="'+id+'" '+(page===id?'aria-current="page"':'')+' class="'+(page===id?'active':'')+'">'+icon(symbol)+title+'</button>').join('')+'</nav><div class="side-foot"><div class="demo"><i></i><div><strong>Demo Data</strong><small>Synthetic records</small></div></div></div>';
 $('#top').innerHTML='<span class="top-label">Workspace <span>/</span> '+esc(modules.find(n=>n[0]===page)?.[2]||'Overview')+'</span><div class="top-right"><div class="search"><input id="search" type="search" placeholder="Search workspace" aria-label="Search workspace"><div id="search-results" hidden></div></div>'+button(icon('mail',17)+' '+workspace.actionCount,'data-page="updates" aria-label="Open updates"','quiet')+'<button class="user-chip" data-page="settings"><span class="avatar">'+esc(workspace.user.split(' ').map(s=>s[0]).join(''))+'</span><span>'+esc(workspace.user)+'<small>'+esc(roles[role])+'</small></span></button></div>';
}
function login(){
 pendingReview=null;
  parentPortal.reset();
  role=null;workspace=null;agentData=null;agentRun=null;familyData=null;csrf='';
  shownDate=null;student=null;selected=null;chat=[];chatOpen=false;
  document.body.classList.add('signed-out');

  $('#sidebar').innerHTML='';
  $('#top').innerHTML='';
  $('#assistant').innerHTML='';

  renderSignIn($('#main'), { api, icon, parentDemo, parentEntry, demoPasswords, onSignIn: startSession });
}
function assistant(){
 $('#assistant').innerHTML=chatOpen?'<section class="assistant-panel" aria-label="SchoolPulse Assistant"><div class="panel-head"><div><h2>SchoolPulse Assistant</h2><p>'+esc(chat.findLast(m=>m.mode)?.mode||'School records and guidance')+'</p></div>'+button('Close','data-chat','quiet')+'</div><div class="chat-log" aria-live="polite">'+(chat.length?chat.map(m=>'<div class="chat-message '+(m.user?'mine':'')+'">'+esc(m.text)+(m.page?'<button class="btn quiet" data-page="'+esc(m.page)+'">Open '+esc(modules.find(n=>n[0]===m.page)?.[2]||'page')+'</button>':'')+'</div>').join(''):'<p>Ask about records or how to use your workspace.</p><div class="suggestions">'+(role==='teacher'?["What is my timetable tomorrow?","How do I mark attendance?"]:role==='parent'?["Show attendance","Show assignments"]:["Show attendance","Show today's school updates"]).map(prompt=>'<button class="btn secondary" data-prompt="'+esc(prompt)+'">'+esc(prompt)+'</button>').join('')+'</div>')+'</div><form id="chat-form"><label class="sr-only" for="question">Question</label><input id="question" required maxlength="500" placeholder="Ask about your school workspace"><button class="btn primary">Send</button></form></section>':button(icon('book',18)+' Ask SchoolPulse','data-chat','primary assistant-launch');
 const log=$('.chat-log');if(log)log.scrollTop=log.scrollHeight;
}
async function ask(question){
 if(!question.trim()||busy)return;
 chat.push({user:true,text:question});assistant();busy=true;
 try{chat.push(await api('assistant',{question}));}catch(error){chat.push({text:error.message});}
 finally{busy=false;assistant();$('#question')?.focus();}
}
function overview(){
 if(!staff())return headline('MY WORKSPACE',role==='teacher'?'Classroom overview':'Family overview',role==='teacher'?'Review your classes, attendance and pending coverage.':'Review your linked child’s records and school updates.')+school().overviewMetrics()+ '<div class="quick-actions">'+(role==='teacher'?button('Mark attendance','data-page="attendance"','primary')+button('My timetable','data-page="timetable"'):button('View student records','data-page="students"','primary')+button('School support updates','data-page="support"'))+'</div>';
 const item=someCase();
 return headline(new Date(workspace.date+'T12:00:00').toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long'}).toUpperCase(),'Operations overview','Review coverage, staffing and student follow-ups for the next school day.')+
 '<section class="hero"><div class="hero-copy"><div class="hero-label"><i></i> COVERAGE BRIEF</div><h2>Keep classes on track.</h2><p>Review school records and approve coverage or support plans in one workspace.</p>'+
 button(item&&!item.closed?'Open coverage case':icon('plus',16)+' Start coverage case',item&&!item.closed?'data-page="cases"':'data-new','light')+'</div></section>'+
 school().overviewMetrics()+
 '<div class="overview-grid"><section class="panel"><div class="panel-head"><div><h2>Priority inbox</h2><p>Work ready for your review</p></div>'+button('View cases','data-page="cases"','quiet')+'</div><div class="inbox-row"><span class="tile">'+icon('case')+'</span><div><strong>'+esc(item?.title||'Prepare tomorrow’s cover')+'</strong><small>'+esc(item?status(item):'Six periods affected by approved leave')+'</small></div>'+button(item?'Open':'Review',item?'data-page="cases"':'data-new','quiet')+'</div><div class="inbox-row"><span class="tile mint">'+icon('heart')+'</span><div><strong>Student support</strong><small>'+workspace.support.length+' recorded referrals</small></div>'+button('Open','data-page="support"','quiet')+'</div></section>'+
 '<section class="panel"><div class="panel-head"><div><h2>School day</h2><p>Current timetable</p></div></div>'+workspace.timetable.filter(p=>['p1','p3','p4'].includes(p.id)).map(p=>'<div class="day-row"><time>'+p.time+'</time><div><strong>'+esc(p.subject)+'</strong><small>'+esc(p.group+' · '+p.room)+'</small></div></div>').join('')+'</section></div>';
}
function casePage(){
 const item=someCase();
 if(!item||newCase)return headline('AGENT OPERATIONS','Coverage cases','Review proposed actions and monitor actual classroom coverage.',staff()?button(icon('plus',16)+' New coverage case','data-new','primary'):'')+
 (staff()?'<section class="panel composer"><h2>Open a coverage case</h2><p>Give the planner a staffing goal or start from the approved leave records.</p><form id="goal-form"><label for="goal">Coverage goal</label><textarea id="goal" required maxlength="500">Three teachers are absent tomorrow. Cover their classes and keep planned lessons on track.</textarea>'+button('Investigate and plan','type="submit"','primary')+'</form></section>':empty('No assignments yet','Your approved substitute assignments will appear here.'));
 const plan=item.plan;
 return (staff()&&workspace.cases.length>1?'<div class="case-picker"><label>Coverage case<select id="case-select">'+workspace.cases.map(c=>'<option value="'+esc(c.id)+'" '+(c.id===item.id?'selected':'')+'>'+esc(c.title+' · '+c.date)+'</option>').join('')+'</select></label></div>':'')+headline('AGENT OPERATIONS',esc(item.title),esc(item.goal||'Review your assigned classes and lesson handoffs.'),pill(status(item),item.closed?'green':'amber'))+
 (staff()?'<div class="tabs"><button data-tab="plan" class="'+(tab==='plan'?'on':'')+'">Coverage plan</button><button data-tab="activity" class="'+(tab==='activity'?'on':'')+'">Activity</button><button data-tab="evidence" class="'+(tab==='evidence'?'on':'')+'">Evidence</button></div>':'')+
 (tab==='activity'&&staff()?activity(item):tab==='evidence'&&staff()?evidence():planView(item,plan));
}
function activity(item){return '<section class="panel"><div class="panel-head"><div><h2>Case activity</h2><p>Decisions, approvals and recorded outcomes</p></div></div><ol class="timeline">'+item.events.map(e=>'<li><strong>'+esc(e.title)+'</strong><p>'+esc(e.detail)+'</p><small>'+esc(new Date(e.at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}))+'</small></li>').join('')+'</ol></section>';}
function evidence(){return '<section class="panel"><div class="panel-head"><div><h2>Evidence used in planning</h2><p>'+esc(workspace.mode)+'</p></div></div><div class="panel-pad"><p><strong>Approved leave</strong> · '+workspace.leave.map(teacherName).map(esc).join(', ')+'</p><p><strong>Published timetable</strong> · '+workspace.timetable.length+' affected periods with room and lesson details.</p><p><strong>Staff records</strong> · Subject qualifications, occupied periods, current workload and workload limits.</p></div></section>';}
function planView(item,plan){
 const prior=item.history.at(-1);
 return '<section class="panel"><div class="panel-head"><div><h2>Coverage plan <span class="version">v'+plan.version+'</span></h2><p>'+(!staff()?'Acknowledge or decline your assignment.':plan.approved?'Approved assignments and classroom outcomes.':prior?'Review the affected assignment. Other assignments were carried forward.':'Review eligible substitutes and lesson handoffs before publishing.')+'</p></div>'+
 (staff()&&!plan.approved?button(icon('check',16)+' Approve assignments','data-approve','primary'):'')+'</div><div class="table-wrap"><table><thead><tr><th>Period</th><th>Lesson handoff</th><th>Substitute</th><th>Status and action</th></tr></thead><tbody>'+
 plan.rows.map(row=>{
 const p=period(row.period), previous=prior?.rows.find(old=>old.period===row.period);
 const edit=staff()&&row.status==='proposed'&&row.alternatives.length?'<select class="candidate" data-period="'+row.period+'" aria-label="Substitute for '+esc(p.group)+'">'+row.alternatives.map(id=>'<option '+(id===row.teacher?'selected':'')+' value="'+id+'">'+esc(teacherName(id))+'</option>').join('')+'</select>':esc(teacherName(row.teacher));
 const qualification=staff()&&row.teacher?'<small>Subject eligible · workload checked</small>':'';
 const changes=previous&&previous.teacher!==row.teacher?'<small>Previously '+esc(teacherName(previous.teacher))+'</small>':'';
 const actions=row.status==='awaiting'?button('Accept','data-action="accept" data-period="'+row.period+'"','quiet')+button('Decline','data-action="decline" data-period="'+row.period+'"','quiet danger'):
 row.status==='accepted'&&staff()?button('Verify class','data-action="verify" data-period="'+row.period+'"','quiet')+button('Lesson missed','data-action="verify-missed" data-period="'+row.period+'"','quiet'):'';
 return '<tr><td><strong>'+esc(p.time+' · '+p.group)+'</strong><small>'+esc(p.room)+'</small></td><td><strong>'+esc(p.subject)+'</strong><small>'+esc(p.lesson)+'</small></td><td>'+edit+changes+qualification+(row.notice?'<small>'+esc(row.notice)+'</small>':'')+'</td><td>'+pill(labels[row.status],row.status==='covered'?'green':'')+'<div class="row-actions">'+actions+'</div>'+(row.recovery?'<small>'+esc(row.recovery)+'</small>':'')+(row.deadline?'<small>Coordinator · due '+esc(row.deadline)+'</small>':'')+'</td></tr>';
 }).join('')+'</tbody></table></div></section>'+(staff()?'<div class="case-aside">'+activity({...item,events:item.events.slice(0,4)})+'</div>':'');
}
let shownDate=null;
function tablePage(kind){
 const isStaff=kind==='staff';
 if(isStaff&&!staff())return headline('SCHOOL RECORDS','Staff & leave','Request leave and review your own requests.')+school().leave();
 return headline('SCHOOL RECORDS',isStaff?'Staff & leave':'Timetable',isStaff?'Subject qualifications, workload and approved leave.':'Periods affected by the current coverage scenario.',isStaff?button('Plan from approved leave','data-new','primary'):'<label>Timetable date<input id="timetable-date" type="date" value="'+esc(shownDate||workspace.date)+'"></label>')+
 '<section class="panel"><div class="table-wrap"><table><thead><tr>'+(isStaff?'<th>Staff member</th><th>Subjects</th><th>Workload</th><th>Availability</th>':'<th>Time</th><th>Class</th><th>Subject</th><th>Room</th><th>Lesson</th><th>Published teacher</th>')+'</tr></thead><tbody>'+
 (isStaff?workspace.people.map(p=>'<tr><td><strong>'+esc(p.name)+'</strong></td><td>'+esc(p.subjects.join(', '))+'</td><td>'+p.load+' / '+p.limit+' periods</td><td>'+pill(workspace.leave.includes(p.id)?'Approved leave':'On duty',workspace.leave.includes(p.id)?'amber':'green')+'</td></tr>').join(''):
 (workspace.selectedTimetable??workspace.timetable).map(p=>{const assignment=someCase()?.plan?.rows.find(row=>row.period===p.id && ['awaiting','accepted','covered'].includes(row.status)); return '<tr><td>'+esc(p.time)+'</td><td><strong>'+esc(p.group)+'</strong></td><td>'+esc(p.subject)+'</td><td>'+esc(p.room)+'</td><td>'+esc(p.lesson)+'</td><td>'+esc(p.published?teacherName(p.published):'Needs coverage')+'</td></tr>';}).join(''))+'</tbody></table></div></section>'+(isStaff?school().leave():'');
}
function support(){
 const items=workspace.support;
 return headline('STUDENT SERVICES','Student support',staff()?'Review evidence, coordinate interventions and follow up with families.':'View school-approved updates for your child.')+
 (staff()?'<section class="panel composer"><h2>Open a referral</h2><form id="support-form"><label for="student">Student</label><select id="student">'+workspace.students.map(student=>'<option value="'+student.id+'">'+esc(student.name+' · '+student.group)+'</option>').join('')+'</select>'+button('Review evidence','type="submit"','primary')+'</form></section>':'')+
 (staff()&&workspace.signals.length?'<section class="panel support-card"><div class="panel-head"><h2>Review signals</h2></div><div class="panel-pad">'+workspace.signals.map(signal=>'<div class="signal"><strong>'+esc(workspace.students.find(p=>p.id===signal.student)?.name)+'</strong><p>'+esc(signal.evidence)+'</p>'+button('Open '+esc(signal.kind)+' review','data-signal="'+signal.student+'" data-kind="'+signal.kind+'"','quiet')+'</div>').join('')+'</div></section>':'')+
 (!items.length?empty('No support cases yet','Student support updates will appear here.'):'')+
 items.map(item=>'<section class="panel support-card"><div class="panel-head"><div><h2>'+esc(workspace.students.find(s=>s.id===item.student)?.name||'School support update')+'</h2><p>Review date · '+esc(item.review)+'</p></div>'+pill(item.status==='active'&&item.taskDone?'Outcome review':item.status==='active'&&item.review<=workspace.date?'Follow-up due':{review:'Needs approval',active:'In progress',closed:'Completed'}[item.status])+'</div><div class="panel-pad">'+
 (staff()?'<p><strong>Evidence</strong> · '+esc(item.evidence)+(item.sourceDate?' <small>Evidence recorded '+esc(item.sourceDate)+'</small>':'')+'</p><p><strong>Assigned to</strong> · '+esc(item.owner)+'</p><p><strong>Proposed intervention</strong> · '+esc(item.recommendation||'Review the records with the class teacher.')+'</p>':'')+
 '<p><strong>Family '+(item.status==='review'?'message draft':'message')+'</strong></p><blockquote>'+esc(item.draft)+'</blockquote>'+
 (staff()&&item.status==='review'?button('Approve support plan','data-support="approve" data-id="'+item.id+'"','primary'):'')+
 (staff()&&item.status==='active'&&!item.taskDone?button('Complete follow-up task','data-support="complete-task" data-id="'+item.id+'"','primary'):'')+
 (staff()&&item.status==='active'&&item.taskDone?'<form class="review-form" data-id="'+item.id+'"><label>Follow-up observation<input name="outcome" required maxlength="500"></label>'+button('Record review and close','type="submit"','primary')+'</form>':'')+
 (staff()&&item.outcome?'<p><strong>Review outcome</strong> · '+esc(item.outcome)+'</p>':'')+'</div></section>').join('');
}
async function refreshAgents(){
 if(page!=='agents'||!staff()||polling)return;
 polling=true;
 try{
 const next=await api('agents');
 const finished=next.runs.find(run=>run.id===pendingReview&&['complete','failed'].includes(run.status));
 if(page==='agents'&&staff()&&finished){
  pendingReview=null;
  agentRun=finished.id;
  const findings=finished.findings.map(finding=>finding.summary+' · '+finding.mode);
  void reviewDialog({
   title:finished.status==='failed'?'Agent review needs attention':'Agent review complete',
   details:[finished.error||finished.task],
   items:findings
  });
 }
 if(page==='agents'&&staff()&&JSON.stringify(next)!==JSON.stringify(agentData)){
 agentData=next;
 const focus=document.activeElement;const focusId=focus?.dataset.agentRun, action=focus?.dataset.agentAction;
 $('#main').innerHTML=agentPage(agentData,agentRun,esc,pill,headline);
 if(focusId||action){[...document.querySelectorAll('[data-agent-run],[data-agent-action]')].find(button=>focusId?button.dataset.agentRun===focusId:button.dataset.agentAction===action&&button.dataset.runId===focus.dataset.runId)?.focus({preventScroll:true});}
 }
 }catch(error){
 if(page==='agents'&&staff()&&!agentData){
 agentData={error:error.message};
 $('#main').innerHTML=agentPage(agentData,agentRun,esc,pill,headline);
 }
 }finally{polling=false;}
}
setInterval(refreshAgents,1700);
function render(){
 document.body.classList.remove('signed-out');
 navigation();
 const pages=school();
 if(!allowed().some(n=>n[0]===page))page='overview';
 $('#main').innerHTML=page==='family'?familyPage(familyData,familyType,esc,headline):page==='agents'?agentPage(agentData,agentRun,esc,pill,headline):page==='overview'?overview():page==='cases'?casePage():page==='support'?support():page==='students'?pages.students(student):['attendance','academics','assignments','evidence','activity','updates'].includes(page)?pages[page]():page==='settings'?headline('ACCOUNT','Settings','Manage your current demo session.')+'<section class="panel panel-pad"><h2>'+esc(workspace.user)+'</h2><p>'+esc(roles[role])+'</p><p>Arbor Valley School · Asia/Kolkata</p>'+button('Sign out','data-logout','primary')+'</section>':tablePage(page);
 assistant();
 if(page==='agents')void refreshAgents();
}
async function act(task,message){
 if(busy)return;busy=true;
 $('#main').setAttribute('aria-busy','true');
 try{await task();await refresh();if(message)toast(message);}catch(error){if(error.status===401)login();toast(error.message);}
 finally{busy=false;$('#main').removeAttribute('aria-busy');}
}
document.addEventListener('click',async event=>{
 const control=event.target.closest('[data-page],[data-new],[data-tab],[data-approve],[data-action],[data-support],[data-student],[data-chat],[data-prompt],[data-logout],[data-leave],[data-signal],[data-case],[data-agent-run],[data-agent-action]');
 if(!control||busy)return;
 event.preventDefault();
 const d=control.dataset;
 if(d.page){
 page=d.page;student=null;tab='plan';newCase=false;render();window.scrollTo(0,0);
 if(page==='family')api('family').then(data=>{familyData=data;if(page==='family'&&role&&role!=='parent')render();}).catch(error=>{if(error.status===401)login();else toast(error.message);});
 }
 else if(d.student){student=d.student;page='students';render();}
 else if(d.agentRun){agentRun=d.agentRun;render();}
 else if(d.agentAction){
  if(d.agentAction==='approve-communication'){
   const run=agentData?.runs.find(item=>item.id===d.runId);
   if(!run?.draft)return;
   const choice=await reviewDialog({title:'Review agent message',details:[run.draft,'This records a dispatch in the demo.'],confirm:'Approve demo dispatch'});
   if(choice!=='accept')return;
  }
  act(async()=>{
   const result=await api('agents',{action:d.agentAction,id:d.runId});
   if(result.runId){pendingReview=result.runId;agentRun=result.runId;}
   agentData=null;
  },'Agent request recorded.');
 }
 else if(d.case){selected=d.case;page='cases';tab='plan';render();}
 else if('chat' in d){chatOpen=!chatOpen;assistant();if(chatOpen)$('#question')?.focus();}
 else if(d.prompt)ask(d.prompt);
 else if('logout' in d)api('logout',{}).then(login).catch(error=>toast(error.message));
 else if(d.leave)act(()=>api('school',{action:'approve-leave',id:d.leave}),'Leave approved. Review the coverage inbox.');
 else if(d.signal)act(()=>api('support',{action:'refer',student:d.signal,kind:d.kind}),'Support case ready for review.');
 else if('new' in d){page='cases';tab='plan';newCase=Boolean(someCase()?.closed);render();$('#goal')?.focus();}
 else if(d.tab){tab=d.tab;render();}
 else if('approve' in d){
 const item=someCase();const edits=Object.fromEntries([...document.querySelectorAll('.candidate')].map(el=>[el.dataset.period,el.value]));
 act(()=>api('case',{id:item.id,action:'approve',version:item.plan.version,edits}),'Assignments approved.');
 }else if(d.action){
 const item=someCase();act(()=>api('case',{id:item.id,period:d.period,action:d.action==='verify-missed'?'verify':d.action,delivered:d.action!=='verify-missed'}),d.action==='decline'?'Response recorded. The affected period was replanned.':'Assignment updated.');
 }else if(d.support)act(()=>api('support',{id:d.id,action:d.support}),'Support plan updated.');
});
document.addEventListener('change',event=>{
 if(event.target.id==='family-publish-kind'){familyType=event.target.value;render();$('#family-publish-kind')?.focus();return;}
 if(event.target.id==='family-publish-scope'){
  const form=event.target.form, scope=event.target.value;
  for(const row of form.querySelectorAll('[data-family-scope]')){
   row.hidden=row.dataset.familyScope!==scope;
   row.querySelector('select').disabled=row.hidden;
  }
  return;
 }
 if(event.target.id==='timetable-date'&&event.target.value){shownDate=event.target.value;api('workspace?date='+encodeURIComponent(shownDate)).then(data=>{workspace.selectedTimetable=data.timetable;render();}).catch(error=>toast(error.message));return;}
 if(event.target.id==='case-select'){selected=event.target.value;render();return;}
 const form=event.target.closest('form[data-school="attendance"]');
 if(form&&['group','date','period'].includes(event.target.name)){
 const values=new FormData(form);$('#attendance-rows').innerHTML=school().attendanceRows(values.get('group'),values.get('date'),Number(values.get('period')));
 }
});
document.addEventListener('input',event=>{
 if(event.target.id!=='search')return;
 const box=$('#search-results'), value=event.target.value;
 const hits=school().search(value);
 box.hidden=!value.trim();
 box.innerHTML=hits.length?hits.map(hit=>'<button '+(hit.student?'data-student="'+hit.student+'"':hit.case?'data-case="'+hit.case+'"':'data-page="'+hit.page+'"')+'>'+esc(hit.label)+'</button>').join(''):'<p>No matching records.</p>';
});
document.addEventListener('submit',event=>{
 event.preventDefault();
 const form=event.target;
 if(form.id==='chat-form')ask($('#question').value);
 else if(form.dataset.familyForm){
 const data=new FormData(form,event.submitter);
 const action=form.dataset.familyForm;
 act(async()=>{
  let payload=Object.fromEntries(data);
  if(action==='material')payload={assignment:payload.assignment,file:await encodeAttachment(data.get('file'))};
  if(action==='link')payload={account:payload.account,student:payload.student,profile:data.has('profile'),health:data.has('health'),remove:payload.decision==='remove'};
  if(action==='publish')payload={kind:payload.kind,scope:payload.scope,target:payload.target,data:Object.fromEntries(
   [...data].filter(([name,value])=>name.startsWith('field-')&&value!=='').map(([name,value])=>[name.slice(6),form.elements[name].dataset.familyMoney?Math.round(Number(value)*100):value]))};
  await api('family',{action,...payload});
 },'Saved to the family portal.');
 }
 else if(form.dataset.school){
 const values=Object.fromEntries(new FormData(form));const action=form.dataset.school;
 if(action==='attendance'){values.period=Number(values.period);values.rows=Object.fromEntries(Object.entries(values).filter(([id])=>/^s\d+$/.test(id)));}
 if(['marks','grade'].includes(action))values.score=Number(values.score);
 act(()=>api('school',{...values,action,key:crypto.randomUUID()}),'Saved to school records.');
 }else if(form.id==='goal-form'){
 const goal=$('#goal').value;
 act(async()=>{const item=await api('create',{goal});selected=item.id;newCase=false;},'Coverage plan ready to review.');
 }else if(form.id==='support-form')act(()=>api('support',{action:'refer',student:$('#student').value}),'Referral ready for review.');
 else if(form.classList.contains('review-form'))act(()=>api('support',{id:form.dataset.id,action:'close',outcome:new FormData(form).get('outcome')}),'Follow-up recorded.');
});
async function boot(){
 try{
  const showSignIn=new URLSearchParams(location.search).get('signin')==='1';
  const [options,identity]=await Promise.all([
   api('login-options'),
   showSignIn?null:api('session').catch(error=>{if(error.status===401)return null;throw error;})
  ]);
  parentDemo=options.parentDemo;
  demoPasswords=options.demoPasswords??{};
  if(identity&&(!parentEntry||identity.role==='parent'))await startSession(identity);
  else login();
 }catch(error){
  $('#main').textContent=error.message;
  $('#main').setAttribute('role','alert');
 }
}
void boot();
