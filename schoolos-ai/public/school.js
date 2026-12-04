export function schoolPages(w,role,esc,pill,headline){
 const staff=role==='principal'||role==='coordinator', editable=role!=='parent';
 const rows=(heads,body)=>'<div class="table-wrap"><table><thead><tr>'+heads.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+body+'</tbody></table></div>';
 const opts=(values)=>values.map(([id,name])=>'<option value="'+esc(id)+'">'+esc(name)+'</option>').join('');
 const people=opts(w.students.map(p=>[p.id,p.name+' · '+p.group]));
 const groups=[...new Set(w.students.map(p=>p.group))];
 const classes=opts(groups.map(g=>[g,g]));
 const date='<label>Date<input type="date" name="date" required value="'+w.date+'"></label>';
 const field=(name,label,type='text',more='')=>'<label>'+label+'<input required name="'+name+'" type="'+type+'" '+more+'></label>';
 const go=(page,text)=>'<button class="btn quiet" data-page="'+page+'">'+text+'</button>';
 const form=(action,description,fields,submit)=>'<section class="panel composer"><h2>'+description+'</h2><form data-school="'+action+'">'+fields+'<button class="btn primary" type="submit">'+submit+'</button></form></section>';
 const ratio=(records)=>records.length?Math.round(100*records.filter(r=>r.status!=='Absent').length/records.length)+'%':'—';
 const studentName=id=>w.students.find(p=>p.id===id)?.name??id;
 const attendanceRows=(group,which=w.date,period=1)=>w.students.filter(p=>p.group===group).map(p=>'<label class="attendance-row"><span>'+esc(p.name)+'</span><select name="'+p.id+'">'+['Present','Absent','Late'].map(status=>'<option '+(w.attendance.find(r=>r.student===p.id&&r.date===which&&r.period===period)?.status===status?'selected':'')+'>'+status+'</option>').join('')+'</select></label>').join('');
 const overviewMetrics=()=>{
 const dates=[...new Set(w.attendance.map(a=>a.date))].sort().slice(-7);
 const trend=dates.map(day=>{const pct=ratio(w.attendance.filter(r=>r.date===day));return '<div class="chart-row"><time>'+day.slice(5)+'</time><div class="bar-track"><span style="width:'+pct+'"></span></div><strong>'+pct+'</strong></div>';}).join('');
 return '<section class="stats">'+[[w.students.length,'Students in view'],[ratio(w.attendance),'Recorded attendance'],[w.actionCount,'Items to review'],[w.signals.length,'Support signals']].map(([n,label])=>'<article><div class="metric">'+n+'</div><strong>'+label+'</strong></article>').join('')+'</section><section class="panel chart"><div class="panel-head"><div><h2>Recent attendance</h2><p>Last '+dates.length+' recorded dates · Present or late</p></div>'+go(role==='parent'?'students':'attendance',role==='parent'?'View student records':'Open attendance')+'</div><div class="panel-pad">'+(trend||'No attendance has been recorded.')+'</div></section>';
 };
 return {
 attendanceRows,overviewMetrics,
 students(filter){
 const list=filter?w.students.filter(p=>p.id===filter):w.students;
 return headline('SCHOOL RECORDS',filter?esc(list[0]?.name||'Student profile'):'Students','Attendance and assessment records update from the same school data.')+(filter?go('students','All students'):'')+
 '<section class="panel">'+rows(['Student','Class','Attendance','Assessments'],list.map(p=>'<tr><td><button class="btn quiet" data-student="'+p.id+'">'+esc(p.name)+'</button></td><td>'+esc(p.group)+'</td><td>'+ratio(w.attendance.filter(r=>r.student===p.id))+'</td><td>'+w.marks.filter(r=>r.student===p.id).length+'</td></tr>').join(''))+'</section>'+
 (filter?'<div class="overview-grid detail-grid"><section class="panel"><div class="panel-head"><h2>Attendance history</h2></div>'+rows(['Date','Period','Status'],w.attendance.filter(r=>r.student===filter).sort((a,b)=>b.date.localeCompare(a.date)).map(r=>'<tr><td>'+r.date+'</td><td>'+r.period+'</td><td>'+esc(r.status)+'</td></tr>').join(''))+'</section><section class="panel"><div class="panel-head"><h2>Assessment history</h2></div>'+rows(['Assessment','Score'],w.marks.filter(r=>r.student===filter).map(r=>'<tr><td>'+esc(r.assessment)+'<small>'+esc(r.subject+' · '+r.date)+'</small></td><td>'+r.score+'%</td></tr>').join(''))+'</section></div>':'');
 },
 attendance(){
 return headline('CLASSROOM','Attendance','Record a class once. Student histories, trends and support signals use the saved register.')+
 form('attendance','Class register','<div class="fields"><label>Class<select name="group">'+classes+'</select></label>'+date+field('period','Period','number','min="1" max="8" value="1"')+'</div><div id="attendance-rows">'+attendanceRows(groups[0])+'</div><label>Reason for a correction<input name="reason" maxlength="200" placeholder="Required when changing a saved record"></label>','Submit attendance')+
 '<section class="panel"><div class="panel-head"><h2>Attendance by class</h2></div>'+rows(['Class','Attendance','Records'],groups.map(group=>{const records=w.attendance.filter(r=>w.students.some(p=>p.id===r.student&&p.group===group));return '<tr><td>'+group+'</td><td>'+ratio(records)+'</td><td>'+records.length+'</td></tr>';}).join(''))+'</section>';
 },
 academics(){
 const subjects=[...new Set(w.marks.map(m=>m.subject))];
 return headline('CLASSROOM','Academics','Review recorded assessment results and add new marks.')+
 (subjects.length?'<section class="panel chart"><div class="panel-head"><div><h2>Subject averages</h2><p>All assessment results visible to this account</p></div></div><div class="panel-pad">'+subjects.map(subject=>{const marks=w.marks.filter(m=>m.subject===subject);const percent=Math.round(marks.reduce((sum,m)=>sum+m.score,0)/marks.length);return '<div class="subject-average"><span>'+esc(subject)+'</span><div class="bar-track"><span style="width:'+percent+'%"></span></div><strong>'+percent+'%</strong></div>';}).join('')+'</div></section>':'')+
 (editable?form('marks','Enter assessment result','<div class="fields"><label>Student<select name="student">'+people+'</select></label>'+date+field('subject','Subject')+field('assessment','Assessment')+field('score','Score (%)','number','min="0" max="100" step="0.1"')+'</div>','Save marks'):'')+
 '<section class="panel">'+rows(['Student','Assessment','Date','Score'],[...w.marks].sort((a,b)=>b.date.localeCompare(a.date)).map(m=>'<tr><td>'+esc(studentName(m.student))+'</td><td>'+esc(m.assessment)+'<small>'+esc(m.subject)+'</small></td><td>'+m.date+'</td><td>'+m.score+'%</td></tr>').join(''))+'</section>';
 },
 assignments(){
 return headline('CLASSROOM','Assignments','Classwork, submissions and grades share the academic record.')+
 (editable?form('assignment','Create assignment','<div class="fields"><label>Class<select name="group">'+classes+'</select></label>'+field('subject','Subject')+field('title','Title')+field('due','Due date','date')+'</div><label>Instructions<textarea name="instructions" required maxlength="500"></textarea></label>','Publish assignment'):'')+
 (w.assignments.length?w.assignments.map(a=>'<section class="panel support-card"><div class="panel-head"><div><h2>'+esc(a.title)+'</h2><p>'+esc(a.group+' · '+a.subject+' · Due '+a.due)+'</p></div>'+pill(a.due<w.date?'Past due':'Open')+'</div><div class="panel-pad"><p>'+esc(a.instructions)+'</p><form data-family-form="material"><input type="hidden" name="assignment" value="'+esc(a.id)+'"><label>Add a study material <input type="file" name="file" accept=".pdf,.txt,.png,.jpg,.jpeg,.webp" required></label><button class="btn secondary">Upload material</button></form><p>'+Object.keys(a.submissions).length+' submissions in view</p><form data-school="submit"><input name="id" type="hidden" value="'+esc(a.id)+'"><label>Student<select name="student">'+opts(w.students.filter(p=>p.group===a.group&&!Object.hasOwn(a.submissions[p.id]??{},'grade')).map(p=>[p.id,p.name]))+'</select></label><label>Submission<textarea name="text" required maxlength="1000"></textarea></label><button class="btn secondary">Save submission</button></form>'+
 Object.entries(a.submissions).map(([id,sub])=>'<div class="submission"><strong>'+esc(studentName(id))+'</strong><p>'+esc(sub.text)+'</p>'+(sub.attachment?'<a class="btn quiet" href="/api/family/attachment/'+encodeURIComponent(sub.attachment.id)+'">Download '+esc(sub.attachment.name)+'</a>':'')+'<small>'+esc(sub.at.slice(0,10))+(sub.grade===undefined?' · Awaiting grade':' · '+sub.grade+'%')+'</small>'+(editable?'<form data-school="grade"><input type="hidden" name="id" value="'+esc(a.id)+'"><input type="hidden" name="student" value="'+esc(id)+'">'+field('score','Grade (%)','number','min="0" max="100"')+'<label>Teacher feedback<textarea name="feedback" maxlength="1000">'+esc(sub.feedback??'')+'</textarea></label><button class="btn quiet">Save grade</button></form>':'')+'</div>').join('')+'</div></section>').join(''):'<div class="empty">No assignments yet.</div>');
 },
 leave(){
 return form('leave','Request leave','<div class="fields">'+(staff?'<label>Teacher<select name="teacher">'+opts(w.people.map(p=>[p.id,p.name]))+'</select></label>':'')+date+'</div>'+field('reason','Reason','text','maxlength="300"'),'Submit leave request')+
 '<section class="panel"><div class="panel-head"><h2>Leave requests</h2></div>'+(w.requests.length?rows(['Date','Teacher','Reason','Status'],w.requests.map(r=>'<tr><td>'+r.date+'</td><td>'+esc(w.people.find(p=>p.id===r.teacher)?.name||w.user)+'</td><td>'+esc(r.reason)+'</td><td>'+pill(r.status)+(staff&&r.status==='pending'?'<button class="btn quiet" data-leave="'+esc(r.id)+'">Approve leave</button>':'')+'</td></tr>').join('')):'<div class="panel-pad">No recorded leave requests.</div>')+'</section>';
 },
 activity(){
 return headline('OPERATIONS','Activity timeline','Recorded changes show the responsible person, time and processing result.')+'<section class="panel">'+(w.activity.length?rows(['Event','Actor','Time','Detail','Result'],w.activity.map(e=>'<tr><td><strong>'+esc(e.type.toLowerCase().replaceAll('_',' '))+'</strong><small>'+esc(e.entity)+'</small></td><td>'+esc(e.actor)+'</td><td>'+esc(new Date(e.at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}))+'</td><td>'+esc(e.detail)+'</td><td>'+pill(e.status,'green')+'</td></tr>').join('')):'<div class="panel-pad">No activity has been recorded yet.</div>')+'</section>';
 },
 evidence(){
 return headline('OPERATIONS','Evidence center','Review the records behind support recommendations and coverage proposals.')+
 '<section class="panel"><div class="panel-head"><h2>Student review signals</h2></div>'+(w.signals.length?rows(['Student','Source','Evidence','Recommended review'],w.signals.map(s=>'<tr><td><button class="btn quiet" data-student="'+s.student+'">'+esc(studentName(s.student))+'</button></td><td>'+esc(s.kind+' · '+s.date)+'</td><td>'+esc(s.evidence)+'</td><td>'+esc(s.recommendation)+'</td></tr>').join('')):'<div class="panel-pad">No active review signals.</div>')+'</section>'+
 '<section class="panel support-card"><div class="panel-head"><h2>Coverage evidence</h2>'+go('cases','Open coverage cases')+'</div><div class="panel-pad">'+(w.cases.map(c=>'<p>'+esc(c.title+' · '+(c.plan?.rows.length??0)+' affected periods · '+c.date)+'</p>').join('')||'No coverage cases yet.')+'</div></section>';
 },
 updates(){
 return headline('WORKSPACE','Notifications','Follow approvals, substitute acknowledgements and support reviews.')+'<section class="panel">'+(w.notifications.length?rows(['Update','Status','Next step'],w.notifications.map(n=>'<tr><td>'+esc(n.label)+'</td><td>'+pill(n.status)+'</td><td>'+go(n.page,'Open record')+'</td></tr>').join('')):'<div class="panel-pad">No notifications for your account.</div>')+'</section>';
 },
 search(text){
 if(!text.trim())return [];
 const q=text.toLowerCase();
 return [...w.students.map(p=>({label:p.name+' · '+p.group,student:p.id})),...w.assignments.map(a=>({label:a.title,page:'assignments'})),...w.people.map(p=>({label:p.name,page:'staff'})),...w.cases.map(c=>({label:c.title,case:c.id})),...w.timetable.map(p=>({label:p.group+' · '+p.subject+' · '+p.time,page:'timetable'})),...groups.map(g=>({label:'Class '+g,page:'students'})),...w.support.map(c=>({label:'Support case · '+(w.students.find(p=>p.id===c.student)?.name||'Family update'),page:'support'}))].filter(x=>x.label.toLowerCase().includes(q)).slice(0,10);
 }
 };
}
