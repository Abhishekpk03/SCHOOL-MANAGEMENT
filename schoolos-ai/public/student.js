
const app=document.querySelector('#student-app'),note=document.querySelector('#notice');
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let invite=location.hash.slice(1),workspace=null,date='',busy=false,connected=true;
if(invite)history.replaceState(null,'',location.pathname);
function say(message){note.hidden=false;note.textContent=message;clearTimeout(say.timer);say.timer=setTimeout(()=>note.hidden=true,4600);}
async function api(path,data){
 const res=await fetch('/student/api/'+path,data?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)}:{});
 const value=await res.json();if(!res.ok){const err=Error(value.error);err.status=res.status;throw err;}return value;
}
function login(){
 app.innerHTML='<main class="gate"><section class="gate-brand"><div><h1>SchoolOS AI</h1><p>Student academics</p></div></section><section class="gate-form"><h2>'+(invite?'Activate student account':'Student sign-in')+'</h2><form data-action="'+(invite?'join':'login')+'">'+
 (!invite?'<label>School name<input name="school" required></label><label>Student identifier<input name="student" required></label>':'')+
 '<label>Password<input type="password" name="password" required '+(invite?'minlength="12"':'')+'></label><button class="btn primary">'+(invite?'Activate account':'Sign in')+'</button></form></section></main>';
}
function draw(){
 if(!workspace)return login();
 const intro='<header class="hub-head"><div><h1>My academics</h1><p>'+esc(workspace.pupil.name+' · '+workspace.pupil.class+workspace.pupil.section+' · '+workspace.school)+'</p><p id="student-connection">'+(connected?'Connected to school':'Reconnecting…')+'</p></div><button class="btn secondary" data-signout>Sign out</button></header>';
 const notices=workspace.notices.map(n=>'<div class="ops-row"><p>'+esc(n.body)+'</p>'+(n.seen?'':'<button class="btn quiet" data-ack="'+esc(n.id)+'">Mark read</button>')+'</div>').join('')||'<p>No academic updates.</p>';
 const schedule=workspace.schedule.map(p=>'<div class="ops-row"><strong>'+esc(p.subject)+'</strong><span>'+esc(p.start+'–'+p.end+' · '+(p.teacher??'Teacher unavailable')+' · '+(p.room??''))+'</span></div>').join('')||'<p>No classes recorded for this date.</p>';
 const assignments=workspace.assignments.map(a=>'<article class="hub-block"><h3>'+esc(a.title)+'</h3><p>'+esc(a.instructions)+'</p><p>Due '+esc(new Date(a.due).toLocaleString())+'</p>'+
 (a.attachment?'<a href="/student/api/file?id='+encodeURIComponent(a.attachment)+'">Download assignment attachment</a>':'')+
 (a.score==null?'<form data-action="submit"><input type="hidden" name="id" value="'+esc(a.id)+'"><label>Your submission<textarea name="body" maxlength="8000" required>'+esc(a.body)+'</textarea></label><button class="btn primary">'+(a.body?'Update submission':'Submit work')+'</button></form>':'<p>Marks: '+esc(a.score)+' / '+esc(a.maximum)+'</p><p>'+esc(a.feedback)+'</p>')+'</article>').join('')||'<p>No published assignments for your class.</p>';
 app.innerHTML='<div class="hub">'+intro+'<main class="hub-content"><section class="hub-box"><h2>Academic updates</h2>'+notices+'</section><section class="hub-box"><h2>My timetable</h2><form data-action="date"><label>Date<input type="date" name="date" value="'+esc(workspace.date)+'" required></label><button class="btn primary">Show date</button></form>'+schedule+'</section><section class="hub-box"><h2>Assignments</h2>'+assignments+'</section></main></div>';
}
async function refresh(force=false){
 try{
  const next=await api('workspace'+(date?'?date='+encodeURIComponent(date):''));
  const changed=JSON.stringify(next)!==JSON.stringify(workspace)||!connected;
  workspace=next;connected=true;
  if(force||changed&&!document.activeElement?.closest('form'))draw();
  else if(document.querySelector('#student-connection'))document.querySelector('#student-connection').textContent='Connected to school';
 }catch(err){
  if(err.status===401){workspace=null;if(force)login();}
  else {connected=false;if(document.querySelector('#student-connection'))document.querySelector('#student-connection').textContent='Reconnecting…';if(force)say(err.message);}
 }
}
app.addEventListener('submit',async ev=>{
 ev.preventDefault();if(busy)return;busy=true;
 const data=Object.fromEntries(new FormData(ev.target)), action=ev.target.dataset.action;
 try{
  if(action==='date'){date=data.date;await refresh(true);return;}
  if(action==='join')data.invite=invite;
  await api(action,data);if(action==='join')invite='';await refresh(true);
 }catch(error){say(error.message);}finally{busy=false;}
});
app.addEventListener('click',async ev=>{
 const btn=ev.target.closest('button');if(!btn)return;
 try{
  if('signout'in btn.dataset){await api('logout',{});workspace=null;login();}
  if(btn.dataset.ack){await api('ack',{id:btn.dataset.ack});await refresh(true);}
 }catch(error){say(error.message);}
});
if(invite)login();else void refresh(true);
setInterval(()=>{if(workspace&&!busy)void refresh();},1800);
