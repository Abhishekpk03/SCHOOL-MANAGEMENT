const $=s=>document.querySelector(s);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const paths={home:'M3 11l9-8 9 8v9H3z M9 20v-7h6v7',case:'M4 6h6l2 2h8v12H4z M8 12h8m-8 4h6',calendar:'M4 6h16v14H4z M4 10h16M8 3v5m8-5v5',people:'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 21v-2a8 5 0 0 1 16 0v2',heart:'M20 5a5 5 0 0 0-8 2 5 5 0 0 0-8-2c-4 4 0 8 8 15 8-7 12-11 8-15z',clock:'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M12 6v6l4 2',plus:'M12 5v14M5 12h14',check:'M5 12l4 4L19 6',open:'M8 5l7 7-7 7',book:'M4 4h6l2 2 2-2h6v15h-6l-2 2-2-2H4z',school:'M3 20h18M5 20V10l7-6 7 6v10M9 20v-5h6v5M12 4V2',mail:'M3 5h18v14H3z M3 6l9 7 9-7'};
const icon=(key,size=19)=>'<svg width="'+size+'" height="'+size+'" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[key]+'"/></svg>';
const roles={coordinator:'Coordinator',principal:'Principal',teacher:'Teacher · Rohan Shah',parent:'Parent'};
const navs=[['overview','home','Overview'],['cases','case','Coverage cases'],['timetable','calendar','Timetable'],['staff','people','Staff & leave'],['support','heart','Student support']];
let newCase=false;
let role=sessionStorage.getItem('role')||'coordinator',page='overview',workspace,selected=null,busy=false,tab='plan';
const staff=()=>role==='coordinator'||role==='principal';
const someCase=()=>workspace.cases.find(item=>item.id===selected)||workspace.cases[0];
const teacherName=id=>workspace.people.find(p=>p.id===id)?.name||'Unassigned';
const period=id=>workspace.timetable.find(p=>p.id===id);
const labels={proposed:'Proposed',awaiting:'Awaiting reply',accepted:'Accepted',declined:'Declined',covered:'Verified',escalated:'Escalated'};
const status=item=>item.closed?'Closed':item.plan?.approved?'Monitoring':'Needs approval';
const pill=(text,kind='')=>'<span class="pill '+kind+'">'+esc(text)+'</span>';
const button=(title,attrs='',type='secondary')=>'<button class="btn '+type+'" '+attrs+'>'+title+'</button>';
const empty=(title,detail)=>'<div class="empty"><strong>'+title+'</strong><p>'+detail+'</p></div>';
const headline=(label,title,description='',actions='')=>'<section class="intro"><div><div class="eyebrow">'+label+'</div><h1>'+title+'</h1>'+(description?'<p>'+description+'</p>':'')+'</div>'+actions+'</section>';
async function api(path,body){
 const res=await fetch('/api/'+path,{headers:{'Content-Type':'application/json','X-Demo-Role':role},...(body?{method:'POST',body:JSON.stringify(body)}:{})});
 const data=await res.json();if(!res.ok)throw Error(data.error);return data;
}
async function refresh(){workspace=await api('workspace');render();}
function toast(message){$('#notice').textContent=message;$('#notice').classList.add('visible');clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('#notice').classList.remove('visible'),4200);}
function navigation(){
 const options=Object.entries(roles).map(([id,name])=>'<option value="'+id+'" '+(role===id?'selected':'')+'>'+esc(name)+'</option>').join('');
 const allowed=staff()?navs:role==='teacher'?[navs[1],navs[2]]:[navs[4]];
 $('#sidebar').innerHTML='<a href="#" class="brand" data-page="'+(staff()?'overview':role==='teacher'?'cases':'support')+'"><span class="brand-icon">'+icon('school',23)+'</span><span>SchoolOS <b>AI</b><small>School operations</small></span></a><div class="school"><span class="school-icon">A</span><div><strong>Arbor Valley School</strong><small>Bengaluru campus</small></div></div><div class="navlabel">WORKSPACE</div><nav>'+allowed.map(([id,symbol,title])=>'<button data-page="'+id+'" class="'+(page===id?'active':'')+'">'+icon(symbol)+title+'</button>').join('')+'</nav><div class="side-foot"><div class="demo"><i></i><div><strong>Demo workspace</strong><small>Synthetic school records</small></div></div><label for="role">View as</label><select id="role">'+options+'</select></div>';
 $('#top').innerHTML='<span class="top-label">Operations <span>/</span> '+esc(navs.find(n=>n[0]===page)?.[2]||'Workspace')+'</span><div class="top-right">'+icon('calendar',17)+'<span>Mon, 7 Dec 2026</span><span class="avatar">'+({coordinator:'PS',principal:'AP',teacher:'RS',parent:'SK'})[role]+'</span></div>';
}
function overview(){
 const item=someCase(), open=workspace.cases.filter(item=>!item.closed).length, approved=item?.plan?.rows.filter(row=>['accepted','covered'].includes(row.status)).length||0;
 const stats=[['calendar',workspace.timetable.length,'Affected periods','Monday timetable'],['people',workspace.leave.length,'Teachers on leave','Approved staff leave'],['check',approved,'Acknowledged or verified','Of '+workspace.timetable.length+' affected periods'],['case',open,'Open coverage cases',open?'In the case inbox':'Nothing in review yet']];
 return headline('MONDAY, 7 DECEMBER','Operations overview','Review coverage, staffing and student follow-ups for the next school day.')+
 '<section class="hero"><div class="hero-copy"><div class="hero-label"><i></i> COVERAGE BRIEF</div><h2>Keep tomorrow’s<br>classes on track.</h2><p>Three teachers are on approved leave. Review the affected lessons and prepare one coordinated coverage plan.</p>'+
 button(item&&!item.closed?'Open coverage case':icon('plus',16)+' Start coverage case',item&&!item.closed?'data-page="cases"':'data-new','light')+'</div></section>'+
 '<section class="stats" aria-label="Coverage metrics">'+stats.map(([symbol,value,title,sub])=>'<article>'+icon(symbol,19)+'<div class="metric">'+value+'</div><strong>'+title+'</strong><small>'+sub+'</small></article>').join('')+'</section>'+
 '<div class="overview-grid"><section class="panel"><div class="panel-head"><div><h2>Priority inbox</h2><p>Work ready for your review</p></div>'+button('View cases','data-page="cases"','quiet')+'</div><div class="inbox-row"><span class="tile">'+icon('case')+'</span><div><strong>'+esc(item?.title||'Prepare tomorrow’s cover')+'</strong><small>'+esc(item?status(item):'Six periods affected by approved leave')+'</small></div>'+button(item?'Open':'Review',item?'data-page="cases"':'data-new','quiet')+'</div><div class="inbox-row"><span class="tile mint">'+icon('heart')+'</span><div><strong>Student support</strong><small>'+workspace.support.length+' recorded referrals</small></div>'+button('Open','data-page="support"','quiet')+'</div></section>'+
 '<section class="panel"><div class="panel-head"><div><h2>School day</h2><p>Monday, 7 December</p></div></div>'+workspace.timetable.filter(p=>['p1','p3','p4'].includes(p.id)).map(p=>'<div class="day-row"><time>'+p.time+'</time><div><strong>'+esc(p.subject)+'</strong><small>'+esc(p.group+' · '+p.room)+'</small></div></div>').join('')+'</section></div>';
}
function casePage(){
 const item=someCase();
 if(!item||newCase)return headline('AGENT OPERATIONS','Coverage cases','Review proposed actions and monitor actual classroom coverage.',staff()?button(icon('plus',16)+' New coverage case','data-new','primary'):'')+
 (staff()?'<section class="panel composer"><h2>Open a coverage case</h2><p>Give the planner a staffing goal or start from the approved leave records.</p><form id="goal-form"><label for="goal">Coverage goal</label><textarea id="goal" required maxlength="500">Three teachers are absent tomorrow. Cover their classes and keep planned lessons on track.</textarea>'+button('Investigate and plan','type="submit"','primary')+'</form></section>':empty('No assignments yet','Your approved substitute assignments will appear here.'));
 const plan=item.plan;
 return headline('AGENT OPERATIONS',esc(item.title),esc(item.goal||'Review your assigned classes and lesson handoffs.'),pill(status(item),item.closed?'green':'amber'))+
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
 const changes=previous&&previous.teacher!==row.teacher?'<small>Previously '+esc(teacherName(previous.teacher))+'</small>':'';
 const actions=row.status==='awaiting'?button('Accept','data-action="accept" data-period="'+row.period+'"','quiet')+button('Decline','data-action="decline" data-period="'+row.period+'"','quiet danger'):
 row.status==='accepted'&&staff()?button('Verify class','data-action="verify" data-period="'+row.period+'"','quiet')+button('Lesson missed','data-action="verify-missed" data-period="'+row.period+'"','quiet'):'';
 return '<tr><td><strong>'+esc(p.time+' · '+p.group)+'</strong><small>'+esc(p.room)+'</small></td><td><strong>'+esc(p.subject)+'</strong><small>'+esc(p.lesson)+'</small></td><td>'+edit+changes+(row.notice?'<small>'+esc(row.notice)+'</small>':'')+'</td><td>'+pill(labels[row.status],row.status==='covered'?'green':'')+'<div class="row-actions">'+actions+'</div>'+(row.recovery?'<small>'+esc(row.recovery)+'</small>':'')+(row.deadline?'<small>Coordinator · due '+esc(row.deadline)+'</small>':'')+'</td></tr>';
 }).join('')+'</tbody></table></div></section>'+(staff()?'<div class="case-aside">'+activity({...item,events:item.events.slice(0,4)})+'</div>':'');
}
function tablePage(kind){
 const isStaff=kind==='staff';
 return headline('SCHOOL RECORDS',isStaff?'Staff & leave':'Timetable',isStaff?'Subject qualifications, workload and approved leave.':'Periods affected by the current coverage scenario.',isStaff?button('Plan from approved leave','data-new','primary'):'')+
 '<section class="panel"><div class="table-wrap"><table><thead><tr>'+(isStaff?'<th>Staff member</th><th>Subjects</th><th>Workload</th><th>Availability</th>':'<th>Time</th><th>Class</th><th>Subject</th><th>Room</th><th>Lesson</th><th>Published teacher</th>')+'</tr></thead><tbody>'+
 (isStaff?workspace.people.map(p=>'<tr><td><strong>'+esc(p.name)+'</strong></td><td>'+esc(p.subjects.join(', '))+'</td><td>'+p.load+' / '+p.limit+' periods</td><td>'+pill(workspace.leave.includes(p.id)?'Approved leave':'On duty',workspace.leave.includes(p.id)?'amber':'green')+'</td></tr>').join(''):
 workspace.timetable.map(p=>{const assignment=someCase()?.plan?.rows.find(row=>row.period===p.id && ['awaiting','accepted','covered'].includes(row.status)); return '<tr><td>'+esc(p.time)+'</td><td><strong>'+esc(p.group)+'</strong></td><td>'+esc(p.subject)+'</td><td>'+esc(p.room)+'</td><td>'+esc(p.lesson)+'</td><td>'+esc(teacherName(assignment?.teacher||p.absent))+'</td></tr>';}).join(''))+'</tbody></table></div></section>';
}
function support(){
 const items=workspace.support;
 return headline('STUDENT SERVICES','Student support',staff()?'Review evidence, coordinate interventions and follow up with families.':'View school-approved updates for your child.')+
 (staff()?'<section class="panel composer"><h2>Open a referral</h2><form id="support-form"><label for="student">Student</label><select id="student">'+workspace.students.map(student=>'<option value="'+student.id+'">'+esc(student.name+' · '+student.group)+'</option>').join('')+'</select>'+button('Review evidence','type="submit"','primary')+'</form></section>':'')+
 (!items.length?empty('No support cases yet','Student support updates will appear here.'):'')+
 items.map(item=>'<section class="panel support-card"><div class="panel-head"><div><h2>'+esc(workspace.students.find(s=>s.id===item.student)?.name||'School support update')+'</h2><p>Review date · '+esc(item.review)+'</p></div>'+pill({review:'Needs approval',active:'Active',closed:'Closed'}[item.status])+'</div><div class="panel-pad">'+
 (staff()?'<p><strong>Evidence</strong> · '+esc(item.evidence)+'</p><p><strong>Assigned to</strong> · '+esc(item.owner)+'</p><p><strong>Proposed intervention</strong> · Meet with the family, agree on a school support plan and review attendance and classwork at the follow-up.</p>':'')+
 '<p><strong>Family '+(item.status==='review'?'message draft':'message')+'</strong></p><blockquote>'+esc(item.draft)+'</blockquote>'+
 (staff()&&item.status==='review'?button('Approve support plan','data-support="approve" data-id="'+item.id+'"','primary'):'')+
 (staff()&&item.status==='active'?'<form class="review-form" data-id="'+item.id+'"><label>Follow-up observation<input name="outcome" required maxlength="500"></label>'+button('Record review and close','type="submit"','primary')+'</form>':'')+
 (staff()&&item.outcome?'<p><strong>Review outcome</strong> · '+esc(item.outcome)+'</p>':'')+'</div></section>').join('');
}
function render(){
 navigation();
 $('#main').innerHTML=page==='overview'?overview():page==='cases'?casePage():page==='support'?support():tablePage(page);
}
async function act(task,message){
 if(busy)return;busy=true;
 $('#main').setAttribute('aria-busy','true');
 try{await task();await refresh();if(message)toast(message);}catch(error){toast(error.message);}
 finally{busy=false;$('#main').removeAttribute('aria-busy');}
}
document.addEventListener('click',event=>{
 const control=event.target.closest('[data-page],[data-new],[data-tab],[data-approve],[data-action],[data-support]');
 if(!control||busy)return;
 event.preventDefault();
 const d=control.dataset;
 if(d.page){page=d.page;tab='plan';newCase=false;render();window.scrollTo(0,0);}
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
 if(event.target.id!=='role'||busy)return;
 role=event.target.value;sessionStorage.setItem('role',role);page=staff()?'overview':role==='teacher'?'cases':'support';tab='plan';selected=null;act(()=>Promise.resolve());
});
document.addEventListener('submit',event=>{
 event.preventDefault();
 const form=event.target;
 if(form.id==='goal-form'){
 const goal=$('#goal').value;
 act(async()=>{const item=await api('create',{goal});selected=item.id;newCase=false;},'Coverage plan ready to review.');
 }else if(form.id==='support-form')act(()=>api('support',{action:'refer',student:$('#student').value}),'Referral ready for review.');
 else if(form.classList.contains('review-form'))act(()=>api('support',{id:form.dataset.id,action:'close',outcome:new FormData(form).get('outcome')}),'Follow-up recorded.');
});
page=staff()?'overview':role==='teacher'?'cases':'support';
refresh().catch(error=>{$('#main').textContent=error.message;});


