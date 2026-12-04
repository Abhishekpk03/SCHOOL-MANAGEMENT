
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
 let w=null,page=start,selectedStudent='',classFilter='',changeFilter='today',date='',close=false,busy=false,edit=null,loop=null,invite='',connection=true;
 const own=()=>w?.role==='teacher', main=()=>root.querySelector('.ops-view');
 const tabs=()=>own()?[['dashboard','My Dashboard'],['students','My Students'],['classes','My Classes'],['assignments','Assignments'],['attendance','Attendance'],['progress','Academic Progress'],['timetable','My Timetable'],['changes','Today’s Schedule Updates'],['leave','Leave and Requests'],['offers','Substitution Requests'],['notifications','Notifications'],['profile','My Profile']]:[['dashboard','Operations overview'],['leave','Leave inbox'],['offers','Substitution coordination'],['timetable','Timetable'],['notifications','Notifications'],['profile','Link accounts']];
 const slots=(rows)=>rows.map(p=>[p.identifier,p.day+' '+p.start+' · '+p.class+p.section+' · '+p.subject]);
 const pupils=()=>[['','Choose a student'],...w.students.map(s=>[s.identifier,s.name+' · '+s.class+s.section])];
 const classes=()=>[...new Set(w.classes.map(p=>p.class+p.section))];
 const periodFields=()=>'<div class="hub-fields">'+fld('School date','date','date',w.date,'required')+select('Period','period',[['','Choose a period'],...slots(w.timetable)])+'</div>';
 const status=s=>'<span class="hub-status">'+e(s)+'</span>';
 const dateForm=()=>form('date',fld('School date','date','date',date||w.date,'required'),'Show date');
 const schedules=(entries)=>entries.length?entries.map(p=>line(p.subject+' · '+p.class+p.section,p.day+' '+p.start+'–'+p.end+(p.room?' · '+p.room:'')+(p.teacher?' · '+(w.teachers.find(t=>t.identifier===p.teacher)?.name??p.teacher):''),p.override?status('Temporary change'):'')).join(''):none('No applicable timetable periods.');
 function notifications(){
  return pane('Notifications',w.notices.length?w.notices.map(n=>line(n.body,n.kind+' · '+n.created.slice(0,16).replace('T',' '),n.seen?status('Read'):btn('Mark read','data-op-notice="'+e(n.id)+'"'))).join(''):none('No operational notifications.'));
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
  const fill='<div class="hub-fields">'+select('Class and subject','period',slots(w.weekly),a?w.weekly.find(p=>p.class===a.class&&p.section===a.section&&p.subject===a.subject)?.identifier:'')+fld('Title','title','text',a?.title,'required')+fld('Deadline','due','datetime-local',a?new Date(new Date(a.due).getTime()-new Date(a.due).getTimezoneOffset()*60000).toISOString().slice(0,16):'','required')+fld('Maximum marks','maximum','number',a?.maximum??100,'min="1" max="1000" required')+'</div>';
  return pane(a?'Edit assignment':'Create assignment',w.weekly.length?form('assignment',val('id',a?.id??'')+fill+area('Instructions','instructions',a?.instructions,true)+fld('Attach a document','file','file')+
   select('Publication','action',[['draft','Save draft'],['publish','Publish to assigned class']],a?.status==='published'?'publish':'draft'),'Save assignment'):none('No assigned timetable periods.'))+
   pane('Assignments and submissions',w.assignments.length?w.assignments.map(a=>'<article class="hub-block"><h3>'+e(a.title)+'</h3><p>'+e(a.class+a.section)+' · '+e(a.subject)+' · '+e(a.status)+' · '+a.recipients.filter(r=>r.submitted).length+' of '+a.recipients.length+' submitted</p>'+fileLink(a.attachment)+
   (a.status!=='cancelled'?btn('Edit','data-op-edit="'+e(a.id)+'"')+btn('Cancel assignment','data-op-cancel="'+e(a.id)+'"'):'')+
   a.recipients.map(r=>'<details><summary>'+e(w.students.find(s=>s.identifier===r.student)?.name??r.student)+' · '+(r.submitted?'Submitted':'Pending')+'</summary>'+
    (r.submitted?'<p>'+e(r.body)+'</p>'+form('assignment',val('id',a.id)+val('student',r.student)+val('action','grade')+fld('Marks','score','number',r.score,'required min="0" max="'+a.maximum+'"')+area('Feedback','feedback',r.feedback),'Save marks'):'')+'</details>').join('')+'</article>').join(''):none('No assignments created.'));
 }

 function view(){
  if(page==='dashboard')return pane(own()?'Your teaching workspace':'School operations',own()?(w.teacher?line(w.teacher.name,w.teacher.department||w.teacher.subject||'Linked teacher')+line('Assigned students',w.students.length+' active students')+line('Today’s timetable',w.timetable.length+' periods')+line('Substitution responses needed',w.offers.filter(o=>o.status==='active').length+' active requests'):none('Your staff account has no linked imported teacher. Ask the principal to link it.')):line(w.agent.connected?'External AI agent connected':'External AI agent not connected',w.agent.pending+' unacknowledged events'+(w.agent.lastSeen?' · Last contact '+w.agent.lastSeen:''))+line('Teacher leave',w.requests.filter(x=>x.status==='approved').length+' approved · '+w.requests.filter(x=>x.status.startsWith('awaiting')).length+' awaiting review')+line('Timetable coordination',w.proposals.filter(x=>x.status==='unresolved').length+' unresolved · '+w.proposals.filter(x=>x.status==='reserved').length+' reserved')+w.agent.failures.map(f=>line(f.entity,f.created+' · '+JSON.stringify(JSON.parse(f.payload)))).join(''))+notifications();
  if(page==='leave')return left();
  if(page==='offers')return offers();
  if(page==='assignments')return assignment();
  if(page==='notifications')return notifications();
  if(page==='timetable')return pane('Effective timetable',dateForm()+schedules(w.timetable))+pane('Recurring timetable',schedules(w.regular));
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
   return pane('My Students',select('Class and section','classFilter',[['','All assigned classes'],...classes().map(x=>[x,x])],classFilter)+fld('Search names or IDs','search','search')+
    '<div class="ops-roster">'+(list.map(s=>'<div data-search="'+e((s.name+' '+s.identifier).toLowerCase())+'">'+line(s.name,s.identifier+' · '+s.class+s.section+' · Active',btn('View profile','data-op-student="'+e(s.identifier)+'"'))+'</div>').join('')||none('No imported students match your assigned classes.'))+'</div>')+
    (p?pane(p.name,'<h3>Attendance history</h3>'+[...w.registers,...w.canonicalAttendance].filter(x=>x.student===p.identifier).map(x=>line(x.date,x.status)).join('')+'<h3>Academic progress</h3>'+w.marks.filter(x=>x.student===p.identifier).map(x=>line(x.subject+' · '+x.assessment,x.score+' / '+x.total)).join('')+'<h3>Assignment history</h3>'+w.assignments.filter(a=>a.recipients.some(r=>r.student===p.identifier)).map(a=>{const r=a.recipients.find(r=>r.student===p.identifier);return line(a.title,r.submitted?(r.score==null?'Submitted':'Graded · '+r.score+'/'+a.maximum):'Pending');}).join('')+'<h3>Observations</h3>'+w.progress.filter(r=>r.student===p.identifier).map(r=>line(r.date,r.note)).join('')):'');
  }
  if(page==='classes')return pane('My Classes',w.classes.length?w.classes.map(c=>line(c.class+c.section+' · '+c.subject,w.students.filter(s=>s.class===c.class&&s.section===c.section).length+' students',btn('Open roster','data-op-class="'+e(c.class+c.section)+'"'))).join(''):none('No imported timetable assignments.'))+pane('Effective timetable',dateForm()+schedules(w.timetable))+pane('Syllabus and examinations',w.academics.map(r=>line(r.title,r.subject+' · '+r.kind+' · '+(r.date??'')+' '+(r.notes??''))).join('')||none('No academic plans or examinations for assigned subjects.'));
  if(page==='attendance')return pane('Record period attendance',dateForm()+(w.timetable.length?form('instruction',val('action','attendance')+periodFields()+select('Student','student',pupils())+select('Status','status',['present','absent','late','excused'].map(x=>[x,x]))+fld('Correction reason (when replacing a saved value)','note'),'Save attendance'):none('No applicable period to record.')))+pane('Attendance history',[...w.registers,...w.canonicalAttendance].map(r=>line(r.student+' · '+r.date,r.status)).join('')||none('No attendance data for your classes.'));
  if(page==='progress')return pane('Record lesson or student progress',dateForm()+(w.timetable.length?form('instruction',periodFields()+select('Update type','action',[['lesson-complete','Lesson completed'],['missed-lesson','Missed lesson'],['syllabus-progress','Syllabus progress'],['observation','Student observation']])+select('Student (for observations)','student',pupils())+area('Notes','note','',true),'Save progress'):none('No applicable period to record.')))+pane('Progress log',w.progress.map(r=>line(r.date+' · '+r.kind,r.note)).join('')||none('No progress updates.'))+pane('Academic marks',w.marks.map(r=>line(r.student+' · '+r.subject+' · '+r.assessment,r.score+' / '+r.total)).join('')||none('No marks for assigned subjects.'));
  if(own())return pane('My Profile',w.teacher?line(w.teacher.name,w.teacher.identifier+' · '+(w.teacher.department??'')+' · '+(w.teacher.qualification??'')):none('No linked teacher profile.'));
  return pane('Link teacher accounts',form('link',select('Imported teacher','teacher',w.teachers.map(t=>[t.identifier,t.name+' · '+t.identifier]))+select('Active staff account','member',w.members.map(m=>[m.id,m.name])),'Link account'))+
   pane('Student academic access',form('student-invite',fld('Imported student identifier','student','text','','required'),'Create activation link')+(invite?'<label>Private student activation link<input readonly value="'+e(invite)+'"></label>':''))+
   pane('External service configuration','<p>School integration ID</p><code>'+e(w.schoolId)+'</code><p>The API accepts school-scoped credentials supplied by the server operator.</p>');
 }
 function draw(){
  if(close||!w)return;
  if(!tabs().some(t=>t[0]===page))page='dashboard';
  root.innerHTML='<header class="hub-head"><div><h1>'+(own()?'Teacher Workspace':'Principal Operations')+'</h1><p role="status" class="ops-connection">'+(connection?'Connected to the shared school server':'Reconnecting to the school server…')+'</p></div><div class="hub-inline">'+btn('School home','data-workspace-home','secondary')+btn('Staff communication','data-open-staff','secondary')+'</div></header><nav class="hub-tabs" aria-label="School operations">'+tabs().map(([key,label])=>btn(e(label),'data-op-page="'+key+'" '+(page===key?'aria-current="page"':''),page===key?'primary':'quiet')).join('')+'</nav><main class="hub-content ops-view">'+view()+'</main>';
 }
 const refresh=async(force=false)=>{
  if(close)return;
  try{
   const next=await api('workspace'+(date?'?date='+encodeURIComponent(date):''));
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
   if(d.opPage){page=d.opPage;edit=null;draw();}
   if(d.opStudent){selectedStudent=d.opStudent;draw();}
   if(d.opClass){page='students';classFilter=d.opClass;draw();}
   if(d.opEdit){edit=d.opEdit;draw();}
   if(d.opCancel&&confirm('Cancel this assignment?')){await api('assignment',{id:d.opCancel,action:'cancel'});edit=null;await refresh(true);}
   if(d.opExtract){busy=true;try{await api('extract-letter',{id:d.opExtract});feedback('Text extracted. Review the dates before approval.');await refresh(true);}finally{busy=false;}}
   if(d.opNotice){await api('ack',{id:d.opNotice});await refresh(true);}
  }catch(err){feedback(err.message);}
 }
 function input(event){
  if(event.target.name==='search'){
   const q=event.target.value.toLowerCase();
   for(const node of root.querySelectorAll('[data-search]'))node.hidden=!node.dataset.search.includes(q);
  }
 }
 function change(event){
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
   if(route==='date'){date=data.date;await refresh(true);return;}
   if(data.file){data.attachment=await readAttachment(data.file);delete data.file;}
   if(data.staffAttachment){data.attachment={staffAttachment:data.staffAttachment};delete data.staffAttachment;}
   if(route==='assignment'&&data.due)data.due=new Date(data.due).toISOString();
   if(route==='propose'){
    data.candidates=values.getAll('candidates').filter(Boolean).map(teacher=>({teacher}));
    data.deadline=new Date(Date.now()+Number(data.minutes)*60000).toISOString();
    data.changes={...(data.lesson?{lesson:data.lesson}:{}),...(values.has('cancelled')?{cancelled:true}:{})};
   }
   const reply=await api(route,data);
   if(route==='student-invite')invite=reply.link;
   if(route==='assignment')edit=null;
   feedback(route==='student-invite'?'Activation link created.':'Saved to the shared school workspace.');
   await refresh(true);
  }catch(err){feedback(err.message);}finally{busy=false;}
 }
 root.addEventListener('click',click);root.addEventListener('submit',submit);root.addEventListener('input',input);root.addEventListener('change',change);
 root.innerHTML='<p class="hub-loading">Loading operations…</p>';
 void refresh(true);loop=setInterval(()=>{if(!busy)void refresh();},1700);
 return ()=>{close=true;clearInterval(loop);root.removeEventListener('click',click);root.removeEventListener('submit',submit);root.removeEventListener('input',input);root.removeEventListener('change',change);};
}

