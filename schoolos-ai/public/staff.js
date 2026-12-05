import {mountOperations} from '/staff/operations.js';
import {mountHub} from '/staff/hub.js';
import {mountInstitutionalWorkspace} from '/staff/principal-hod.js';
const embedded=location.pathname==='/staff/panel';
const rawRole=new URLSearchParams(location.search).get('role');
const entryRole=(rawRole==='principal'||rawRole==='hod'||rawRole==='teacher')?rawRole:null;
if(embedded)document.body.classList.add('embedded');

const $=s=>document.querySelector(s);
const safe=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const button=(label,attrs='',kind='')=>'<button type="button" class="btn '+kind+'" '+attrs+'>'+label+'</button>';
const badge=(value)=>'<span class="badge">'+safe(value)+'</span>';
const avatar=(name,online=false)=>'<span class="face'+(online?' online':'')+'" aria-hidden="true">'+safe(name?.split(/\s+/).slice(0,2).map(n=>n[0]).join('')||'?')+'</span>';
const input=(name,label,type='text',extra='')=>'<label>'+label+'<input name="'+name+'" type="'+type+'" '+extra+'></label>';
const statusText=(value)=>String(value).replaceAll('_',' ').toLowerCase();
const fileUrl=(id,preview=false)=>'/staff/api/file?id='+encodeURIComponent(id)+(preview?'&preview=1':'');
const clip=(value,max=140)=>String(value??'').slice(0,max);
const api=async(path,data)=>{
 const res=await fetch('/staff/api/'+path,{...(data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})});
 const body=await res.json();
 if(!res.ok){const error=Error(body.error);error.status=res.status;throw error;}return body;
};
let model=null, active=null, details=null, events=null, mode='login', invite=new URLSearchParams(location.hash.slice(1)).get('invite')||'', setup=false, demoMode=false, demoAccounts=[], currentActor=null;
let replyTo=null, editing=null, uploads=[], draft='', messages=[], before=null, hasMore=false, query='', bookmarks=false, directory='', showArchive=false;
let cycle=false, again=false, lastTyping=0, dismissedTyping=0, recording=null, nonce=null, writeBusy=false, mounted=false;
let messageDelay, noticeDelay, closeHub=null,closeOps=null;
function showOps(section='dashboard',attachment=''){if(closeOps)return;if(closeHub){closeHub();closeHub=null;}mounted=false;events?.close();events=null;document.body.classList.remove('room-open');$('#app').innerHTML='<div id="ops" class="hub"></div>';closeOps=mountOperations($('#ops'),notice,section,attachment);}
async function showInstitutional(initialMode){if(closeOps){closeOps();closeOps=null;}if(closeHub){closeHub();closeHub=null;}mounted=false;events?.close();events=null;document.body.classList.remove('room-open');$('#app').innerHTML='<div id="inst-ws"></div>';await mountInstitutionalWorkspace($('#inst-ws'),{initialMode,onSwitchToTeacher:()=>showOps(),onOpenStaffChat:()=>connect(),onOpenHub:()=>showHub(),onOpenOperations:section=>showOps(section),onOpenHome:()=>showHome(),onSignOut:async()=>{await api('logout',{});model=null;currentActor=null;clearRoom();mode='login';loginScreen();}});}
function showHub(section='intake'){
 if(closeHub)return;mounted=false;events?.close();events=null;document.body.classList.remove('room-open');
 $('#app').innerHTML='<div id="hub" class="hub"></div>';
 closeHub=mountHub($('#hub'),notice,section);
}
async function showHome(openTarget=false){
 if(closeHub){closeHub();closeHub=null;}
 if(closeOps){closeOps();closeOps=null;}
 mounted=false;events?.close();events=null;document.body.classList.remove('room-open');
 $('#app').innerHTML='<p class="hub-loading">Loading your school workspace…</p>';
 try{
  const workspace=await api('workspace');
  model=workspace;const principal=model.actor.role==='principal';
  const [hub,institution]=await Promise.all([api('hub/workspace'),api('inst/context')]);
  const isHod=Boolean(institution.hodDepartments?.length);
  const institutionalAccess=principal||isHod;
  currentActor={id:model.actor.id,name:model.actor.name,role:model.actor.role,effectiveRole:principal?'principal':isHod?'hod':'teacher',email:model.actor.email,isHod};
  if(openTarget){
   if(principal){await showInstitutional('principal');return;}
   if(isHod){await showInstitutional('hod');return;}
   showOps();return;
  }
  const imported=Object.values(hub.counts).reduce((total,item)=>total+(item?.count||0),0);
  const references=hub.references.reduce((total,item)=>total+item.count,0);
  const nudge=principal&&!imported?'<div class="home-communication home-operation"><div><h2>No approved school records yet</h2><p>'+(hub.files.length?'Review and approve the uploads in Intake to populate your school’s datasets.':'Upload an authorized roster, marks sheet, attendance register or timetable to populate your school’s datasets.')+'</p></div>'+button(hub.files.length?'Review uploads':'Upload school records','data-open-hub="intake"','primary')+'</div>':'';
  const cards=[
   ['upload','Upload or enter school data','Import spreadsheets, documents, and scans, or enter a record manually.','Open upload & entry','intake'],
   ...(principal?[['source','Use data from an existing system','Connect an authorized school export and review records before importing them.','Connect a source','sources']]:[]),
   ['records',principal?'Use data already imported':'Review your previous uploads',principal?(imported?imported+' approved school records are available by dataset.':'No approved school records yet. You can review the datasets and see what is missing.'):(hub.files.length?hub.files.length+' files in your intake inbox.':'Your intake inbox is empty.'),principal?'View school datasets':'View my files',principal?'records':'intake'],
   ['reference','Browse public reference data',references?references+' published observations are available for reference. They do not populate your school’s records.':'No public reference data has been loaded yet.','View public data','reference']
  ];
  $('#app').innerHTML='<main class="school-home"><header class="home-top"><span class="brand-mark">S</span><div><strong>ClassWeave</strong><small>'+safe(model.actor.schoolName)+'</small></div><button class="btn quiet home-signout" data-home-signout>Sign out</button></header><section class="home-body"><h1>How would you like to get started?</h1><p>Choose how to add school information or view the data already available.</p>'+nudge+(institutionalAccess?'<div class="home-communication home-operation"><div><h2>'+(principal?'Principal workspace':'Head of Department workspace')+'</h2><p>Review approvals, delegation and departmental activity.</p></div>'+button('Open institutional workspace','data-open-institutional','primary')+'</div>':'')+'<div class="home-communication home-operation"><div><h2>'+(principal?'Principal operations':'Teacher workspace')+'</h2><p>'+(principal?'Review teacher leave, approve substitutions, and link accounts.':'Open assigned classes, attendance, assignments, leave, and timetable.')+'</p></div>'+button(principal?'Open principal operations':'Open teacher workspace','data-open-ops','primary')+(principal?button('Workflow activity','data-open-ops="workflows"','secondary'):'')+'</div><div class="home-grid">'+cards.map(([icon,title,description,action,section])=>'<article class="home-card"><span class="home-icon" aria-hidden="true">'+({upload:'↑',source:'↔',records:'≡',reference:'◉'})[icon]+'</span><h2>'+safe(title)+'</h2><p>'+safe(description)+'</p>'+button(safe(action),'data-open-hub="'+section+'"','primary')+'</article>').join('')+'</div>'+'<div class="home-communication"><div><h2>Staff communication</h2><p>Open conversations, groups, and announcements.</p></div>'+button('Open staff communication','data-open-staff','secondary')+'</div></section></main>';
 }catch(error){if(error.status===401){model=null;mode='login';loginScreen();}else $('#app').innerHTML='<p class="hub-loading" role="alert">'+safe(error.message)+'</p>'+button('Retry','data-workspace-home','secondary');}
}
const selected=()=>model?.conversations.find(c=>c.id===active);
const params=()=>'?conversation='+encodeURIComponent(active??'');
function notice(value){
 const node=$('#notice');node.textContent=value;node.hidden=false;clearTimeout(noticeDelay);noticeDelay=setTimeout(()=>{node.hidden=true;},4300);
}
function fail(error){notice(error.message);}
const recoveryFields=new URLSearchParams(location.hash.slice(1));
let recoveryCode=recoveryFields.get('code')??'',recoveryEmail=recoveryFields.get('email')??'';
if(location.search.includes('recover')&&recoveryCode)history.replaceState(null,'',location.pathname+location.search);
function loginScreen(){
 mounted=false;events?.close();events=null;
 const joining=mode==='join', initial=mode==='setup', recovering=mode==='recover';
 const roleMeta={
  principal:{space:'Principal workspace',headline:'Lead your institution with clarity.',sub:'Approvals, school-wide analytics, staff delegation, and AI oversight.',title:'Principal Sign-In',desc:'Sign in with your principal school email and password.'},
  hod:{space:'HOD workspace',headline:'Coordinate your department.',sub:'Department teachers, academic progress, workload balance, and escalations.',title:'Head of Department (HOD) Sign-In',desc:'Sign in with your HOD school email and password.'},
  teacher:{space:'Teacher workspace',headline:'Ready for your school day?',sub:'Find your classes, attendance, assignments, leave, and timetable in one place.',title:'Teacher Sign-In',desc:'Sign in with your teacher school email and password.'}
 };
 const meta=roleMeta[entryRole]||{space:'Staff workspace',headline:'Keep your school connected.',sub:'Private conversations, staff groups and official announcements in one place.',title:'Staff Sign-In',desc:'Sign in with your individual teacher, HOD, or principal account.'};
 const matchingDemo=demoMode&&mode==='login'?demoAccounts.filter(a=>!entryRole||a.role===entryRole):[];
 const demoCards=matchingDemo.length?'<div class="demo-box" aria-label="Demo credentials"><div class="demo-box-head"><strong>Demo Credentials</strong><span>Synthetic demo environment</span></div>'+
  matchingDemo.map((acc,idx)=>'<div class="demo-account" data-demo-index="'+idx+'">'+
   '<div class="demo-account-title"><strong>'+safe(acc.label)+'</strong>'+(acc.secondary?'<small>'+safe(acc.secondary)+'</small>':'')+'</div>'+
   '<div class="demo-cred-row"><span>School Email</span><code>'+safe(acc.email)+'</code>'+button('Copy email','data-copy-text="'+safe(acc.email)+'"','mini quiet')+'</div>'+
   '<div class="demo-cred-row"><span>Password</span><code>'+safe(acc.password)+'</code>'+button('Copy password','data-copy-text="'+safe(acc.password)+'"','mini quiet')+'</div>'+
   '<div class="demo-cred-actions">'+button('Use Demo Credentials','data-use-demo="'+idx+'"','secondary')+button('Demo Login','data-demo-login="'+idx+'"','primary')+'</div>'+
  '</div>').join('')+'</div>':'';
 const switchBanner=currentActor&&mode==='login'?'<div class="switch-banner" role="status"><p>Signed in as <strong>'+safe(currentActor.name)+'</strong> ('+safe(currentActor.effectiveRole)+'). Sign in below to switch accounts or continue to your active workspace.</p><div class="switch-actions">'+button('Open '+safe(currentActor.effectiveRole)+' workspace','data-switch-continue','secondary')+button('Sign out','data-switch-signout','quiet')+'</div></div>':'';
 const secondaryLinks=(mode==='login'&&entryRole!=='teacher'?button('Reset principal password','data-mode="recover"','quiet'):'')+(mode!=='login'?button('Back to sign-in','data-mode="login"','quiet'):'')+(mode!=='join'?button('Join a school','data-mode="join"','quiet'):'')+(setup&&mode!=='setup'?button('Set up a school','data-mode="setup"','quiet'):'');
 const linksHtml=demoMode&&mode==='login'?(secondaryLinks?'<details class="gate-advanced"><summary>Advanced setup &amp; recovery</summary><div class="gate-links">'+secondaryLinks+'</div></details>':''):'<div class="gate-links">'+secondaryLinks+'</div>';
 $('#app').innerHTML='<main class="gate"><section class="gate-brand"><div class="brand-mark">C</div><div><strong>ClassWeave</strong><small>'+safe(meta.space)+'</small></div><h1>'+safe(meta.headline)+'</h1><p>'+safe(meta.sub)+'</p></section><section class="gate-form">'+(embedded?'':'<a class="back" href="/">← Choose another workspace</a>')+'<h2>'+(recovering?'Reset principal password':initial?'Set up your school':joining?'Join your school':safe(meta.title))+'</h2><p>'+(recovering?'Enter the one-time recovery code and choose a new password.':initial?'Create the principal account and set up your school departments.':joining?'Use your principal’s invitation or school joining code.':safe(meta.desc))+'</p>'+switchBanner+demoCards+'<form id="login-form">'+
 (initial?input('key','Setup key','password','required')+input('school','School name','text','required maxlength="120"')+input('departments','Departments, separated by commas'):'')+
 (initial||joining?input('name','Full name','text','required maxlength="80"'):'')+input('email','School email','email','required autocomplete="username"'+(recovering?' value="'+safe(recoveryEmail)+'"':''))+input('password',recovering?'New password':'Password','password','required '+(initial||joining?'minlength="12" ':'')+'maxlength="128" autocomplete="'+(recovering||initial||joining?'new-password':'current-password')+'"')+
 (recovering?input('code','Recovery code','password','required autocomplete="off" value="'+safe(recoveryCode)+'"'): '')+(joining&&!invite?input('code','School joining code','text','required'):'')+(mode==='login'?button('Show password','data-toggle-password aria-pressed="false"','quiet'):'')+'<p id="login-error" class="gate-error" role="alert" hidden></p><div id="school-selection"></div><button class="btn primary">'+(recovering?'Reset password':initial?'Create workspace':joining?'Join school':'Sign in')+'</button></form>'+linksHtml+'</section></main>';
}
async function start(){
 try{
 const response=await api('status');setup=response.setupAvailable;demoMode=Boolean(response.demoMode);demoAccounts=response.demoAccounts||[];currentActor=response.actor||null;
 if(new URLSearchParams(location.search).has('recover')){mode='recover';loginScreen();}
 else if(invite){mode='join';loginScreen();}
 else if(response.authenticated){
  if(entryRole&&currentActor&&entryRole!==currentActor.effectiveRole){mode='login';loginScreen();}
  else await showHome(true);
 }
 else{mode=(setup&&!demoMode&&!entryRole)?'setup':'login';loginScreen();}
 }catch(error){$('#app').textContent=error.message;}
}
function shell(){
 mounted=true;
 $('#app').innerHTML='<div class="workspace"><aside class="sidebar"><header class="identity"><span class="brand-mark">S</span><div><strong>ClassWeave</strong><small>Staff communication</small></div></header><div id="side"></div></aside><main class="conversation"><header id="header"></header><div id="message-list" class="messages" role="log" aria-label="Conversation messages" aria-live="polite"></div><footer id="composer"></footer></main><aside id="info" class="information" aria-label="Conversation information"></aside></div>';
}
function side(){
 const grouped=[['Direct messages','direct'],['Staff groups','group'],['Official announcements','announcement']];
 const show=model.conversations.filter(c=>(showArchive||!c.archived)&&(!directory||c.name.toLowerCase().includes(directory.toLowerCase())));
 const people=model.directory.filter(member=>member.id!==model.actor.id&&member.status==='active'&&(member.name+' '+(member.department_name||'')+' '+member.role).toLowerCase().includes(directory.toLowerCase()));
 const target=$('#side');
 const focused=document.activeElement?.id==='staff-search', caret=focused?document.activeElement.selectionStart:null;
 target.innerHTML='<div class="school-label">'+safe(model.actor.schoolName)+'</div><div class="side-actions">'+button('School home','data-workspace-home','sidebtn')+button('Operations','data-open-ops','sidebtn')+button('Staff directory','data-dialog="directory"','sidebtn')+button('Notifications','data-notifications','sidebtn')+button('Data Hub','data-open-hub','sidebtn')+
 (model.actor.role==='principal'?button('Invite staff','data-dialog="invite"','sidebtn'):'')+(model.actor.groupPermission?button('Create group','data-dialog="group"','sidebtn'):'')+'</div>'+
 grouped.map(([label,type])=>'<section class="nav-group"><h2>'+label+'</h2>'+(show.filter(c=>c.type===type).map(c=>'<button class="room '+(c.id===active?'current':'')+'" data-room="'+safe(c.id)+'"><span class="room-icon">'+(type==='direct'?'@':type==='group'?'#':'!')+'</span><span>'+safe(c.name)+'</span>'+(c.archived?badge('Archived'):c.unread?badge(c.unread):'')+'</button>').join('')||'<p class="side-empty">'+(type==='direct'?'Start from the staff directory.':'No conversations yet.')+'</p>')+'</section>').join('')+
 '<div class="directory"><label for="staff-search">Find staff or groups</label><input id="staff-search" type="search" value="'+safe(directory)+'" placeholder="Name, department or group">'+people.slice(0,8).map(person=>'<button class="directory-person" data-direct="'+safe(person.id)+'">'+avatar(person.name,person.online)+'<span>'+safe(person.name)+'<small>'+safe(person.department_name||person.role)+'</small></span></button>').join('')+'</div>'+
 '<footer class="profile">'+avatar(model.actor.name,true)+'<div><strong>'+safe(model.actor.name)+'</strong><small>'+safe(model.actor.role)+'</small></div>'+button('Account','data-dialog="account"','sidebtn')+'</footer>';
 if(focused){const search=$('#staff-search');search.focus({preventScroll:true});if(caret!==null&&search.type!=='search')search.setSelectionRange(caret,caret);}
}
function header(){
 const c=selected(), target=$('#header');
 document.body.classList.toggle('room-open',Boolean(c));
 target.innerHTML=c?'<div class="room-head">'+button('Conversations','data-mobile-back','quiet mobile')+(c.image?'<img class="group-image" src="'+fileUrl(c.image,true)+'" alt="">':avatar(c.name))+'<div><h1>'+safe(c.name)+'</h1><small>'+safe(c.description||(c.type==='direct'?'Private staff conversation':c.type==='announcement'?'Principal announcements':'Staff group'))+'</small></div>'+button('Details','data-details aria-expanded="'+document.body.classList.contains('show-info')+'"','quiet')+'</div>'+
 '<form id="conversation-search"><input type="search" name="q" aria-label="Search messages" placeholder="Search conversation" value="'+safe(query)+'"><button class="btn quiet">Search</button>'+button(bookmarks?'Show all':'Bookmarks','data-bookmarks','quiet')+'</form>':'<div class="room-head"><h1>Staff communication</h1></div>';
}
function renderAttachment(a,images=true){
 const url=fileUrl(a.id);
 const toHub=model?.actor.role==='principal'?button('Add to Data Hub','data-hub-file-link="'+safe(a.id)+'"','mini'):model?.actor.role==='teacher'&&!a.mime.startsWith('audio/')?button('Use as leave letter','data-ops-letter="'+safe(a.id)+'"','mini'):'';
 if(a.mime.startsWith('image/')&&images)return '<div class="attachment visual"><a href="'+url+'"><img src="'+fileUrl(a.id,true)+'" alt="'+safe(a.name)+'" loading="lazy"><span>'+safe(a.name)+'</span></a>'+toHub+'</div>';
 if(a.mime.startsWith('audio/'))return '<div class="attachment voice"><audio controls preload="none" src="'+fileUrl(a.id,true)+'"></audio><a href="'+url+'">'+safe(a.name)+'</a></div>';
 return '<div class="attachment"><a href="'+url+'">'+safe(a.name)+'</a>'+toHub+(/application\/pdf|text\/csv|image\//.test(a.mime)?'<a href="'+fileUrl(a.id,true)+'" target="_blank" rel="noopener">Preview</a>':'')+'</div>';
}
function renderMessages(){
 const target=$('#message-list'), c=selected();
 if(!c){target.innerHTML='<div class="empty"><strong>Choose a conversation</strong><p>Start a private message from the staff directory or select an existing channel.</p></div>';return;}
 const near=target.scrollHeight-target.scrollTop-target.clientHeight<105;
 const previousScroll=target.scrollTop;
 target.innerHTML=(hasMore?button('Load older messages','data-older','quiet older'):'')+
 (messages.length?messages.map(m=>{
  const me=m.sender===model.actor.id, previous=messages.find(p=>p.id===m.reply);
  const quote=m.reply?'<blockquote>'+safe(previous?.deleted?'Original message removed':previous?clip(previous.content||'Attachment'):'Reply to an earlier message')+'</blockquote>':'';
  const rendered=safe(m.content).replace(/@\{([a-f0-9-]+)\}/g,(_m,id)=>'<span class="mention">@'+safe(details?.members.find(p=>p.id===id)?.name||'Staff member')+'</span>');
  const ops=m.deleted?'':button('Reply','data-msg="'+m.id+'" data-mop="reply"','mini')+button('React','data-msg="'+m.id+'" data-mop="react"','mini')+
   button(m.bookmarked?'Unbookmark':'Bookmark','data-msg="'+m.id+'" data-mop="bookmark"','mini')+
   (c.type==='direct'||c.admin||model.actor.role==='principal'?button(m.pinned?'Unpin':'Pin','data-msg="'+m.id+'" data-mop="pin"','mini'):'')+
   (c.type!=='announcement'||model.actor.role==='principal'?button('Forward','data-msg="'+m.id+'" data-mop="forward"','mini'):'')+
   (me?button('Edit','data-msg="'+m.id+'" data-mop="edit"','mini')+button('Delete','data-msg="'+m.id+'" data-mop="delete"','mini danger'):'');
  const receipt=me&&!m.deleted&&m.receipts?(m.receipts.read?'Read by '+m.receipts.read:m.receipts.delivered?'Delivered to '+m.receipts.delivered:'Sent'):'';
  return '<article class="message '+(me?'mine':'')+'" id="m-'+safe(m.id)+'">'+avatar(m.senderName)+'<div class="message-body"><div class="message-meta"><strong>'+safe(m.senderName)+'</strong><time datetime="'+safe(m.created)+'">'+safe(new Date(m.created).toLocaleString([], {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}))+'</time>'+(m.edited?'<span>Edited</span>':'')+(m.pinned?badge('Pinned'):'')+'</div>'+
   (m.forwarded?'<small>Forwarded</small>':'')+quote+(m.deleted?'<em>Message deleted</em>':'<div class="text">'+rendered+'</div>'+m.attachments.map(a=>renderAttachment(a)).join(''))+
   '<div class="reactions">'+m.reactions.map(r=>button(safe(r.emoji)+' '+r.count,'data-msg="'+m.id+'" data-mop="reaction" data-emoji="'+safe(r.emoji)+'" aria-pressed="'+Boolean(r.mine)+'"','mini')).join('')+'</div><div class="message-tools">'+ops+(receipt?'<small>'+receipt+'</small>':'')+'</div></div></article>';
 }).join(''):'<div class="empty"><strong>'+(query?'No matching messages':bookmarks?'No bookmarks':'No messages yet')+'</strong><p>'+(query?'Try another search term.':bookmarks?'Bookmark messages to find them here.':'New messages will appear here.')+'</p></div>');
 if(near)target.scrollTop=target.scrollHeight;else target.scrollTop=previousScroll;
}
function compose(){
 const c=selected(), target=$('#composer'), writable=c&&!c.archived&&(c.type!=='announcement'||model.actor.role==='principal');
 if(!c){target.innerHTML='';return;}
 if(!writable){target.innerHTML='<p class="readonly">'+(c.archived?'This conversation is archived.':'Only principals can publish here.')+'</p>';return;}
 target.innerHTML='<div id="typing" role="status"></div><div id="compose-context"></div><form id="send"><label class="sr" for="draft">Message</label><textarea id="draft" rows="2" maxlength="8000" placeholder="'+(c.type==='announcement'?'Write an official announcement':'Write a message')+'">'+safe(draft)+'</textarea><div class="composer-actions">'+
 '<label class="btn quiet attach">Attach files<input id="files" type="file" multiple accept=".pdf,.xlsx,.xls,.csv,.docx,.doc,.png,.jpg,.jpeg,.webp,.gif,.webm,.ogg,.wav,.mp3,.m4a"></label>'+
 button('Record voice','data-record','quiet')+(c.type==='group'?button('Mention','data-dialog="mention"','quiet'):'')+
 '<button class="btn primary">'+(c.type==='announcement'?'Publish':'Send')+'</button></div></form>';
 composeContext();
}
function composeContext(){
 const target=$('#compose-context');
 if(!target)return;
 target.innerHTML=(editing||replyTo?'<div class="compose-chip">'+safe(editing?'Editing message':'Reply to '+replyTo.senderName)+button('Cancel','data-cancel-context','quiet')+'</div>':'')+
 uploads.map((a,i)=>'<div class="compose-chip">'+safe(a.name)+button('Remove','data-unfile="'+i+'"','quiet')+'</div>').join('');
}

function info(){
 const target=$('#info'), c=selected();
 if(!c){target.innerHTML='<h2>Conversation details</h2><p>Join or select a conversation.</p>';return;}
 const admin=c.type!=='direct'&&(c.admin||model.actor.role==='principal');
 const custom=admin&&c.type==='group'&&!c.auto;
 const members=details?.members??[], seen=new Set(members.map(m=>m.id));
 target.innerHTML='<div class="info-head"><h2>Conversation details</h2>'+button('Close','data-details','quiet')+'</div>'+
 '<section><h3>Participants · '+members.length+'</h3>'+members.map(m=>{
  const presence=model.directory.find(p=>p.id===m.id)?.online;
  return '<div class="member">'+avatar(m.name,presence)+'<div><strong>'+safe(m.name)+'</strong><small>'+safe((m.admin&&c.type!=='direct'?'Admin · ':'')+(presence?'Online':m.status==='active'?'Offline':m.status))+'</small></div>'+
  (custom&&m.id!==model.actor.id&&m.id!==c.owner?'<details><summary>Manage</summary>'+button(m.admin?'Remove admin':'Make admin','data-group-member="'+safe(m.id)+'" data-member-op="'+(m.admin?'member':'admin')+'"','mini')+button('Remove member','data-group-member="'+safe(m.id)+'" data-member-op="remove"','mini danger')+'</details>':'')+'</div>';
 }).join('')+(custom&&model.directory.some(p=>p.status==='active'&&!seen.has(p.id))?button('Add member','data-dialog="add-member"','quiet'):'')+'</section>'+
 '<section><h3>Pinned messages</h3>'+((details?.pins??[]).map(m=>'<p>'+safe(clip(m.content||'Attachment'))+'</p>').join('')||'<small>No pinned messages.</small>')+'</section>'+
 '<section><h3>Shared files & images</h3>'+((details?.attachments??[]).map(a=>renderAttachment(a,false)).join('')||'<small>No shared files.</small>')+'</section>'+
 (c.type!=='direct'?'<section><h3>Group activity</h3>'+((details?.history??[]).map(e=>'<p>'+safe(statusText(e.kind))+' <small>'+safe(new Date(e.at).toLocaleDateString())+'</small></p>').join('')||'<small>No group changes recorded.</small>')+'</section>':'')+
 '<section><h3>Settings</h3>'+button(c.muted?'Unmute conversation':'Mute conversation','data-setting="muted"','quiet')+
 (admin?button('Edit group details','data-dialog="settings"','quiet')+button(c.archived?'Restore group':'Archive group','data-setting="archived"','quiet'):'')+
 '<p><small>AI processing permission is '+(c.ai_enabled?'enabled':'disabled')+'. Conversation analysis is not active.</small></p>'+
 (admin?button(c.ai_enabled?'Disable AI permission':'Allow future AI processing','data-setting="aiEnabled"','quiet'):'')+'</section>';
}
function dialog(title,body){
 const node=$('#dialog');node.innerHTML='<header><h2 id="dialog-title">'+safe(title)+'</h2>'+button('Close','data-close','quiet')+'</header><div class="dialog-body">'+body+'</div>';
 if(!node.open)node.showModal();
}
const form=(type,inner,submit)=>'<form data-form="'+type+'">'+inner+'<button class="btn primary">'+submit+'</button></form>';
const opts=(list)=>list.map(item=>'<option value="'+safe(item.id)+'">'+safe(item.name)+'</option>').join('');
const select=(name,label,choices)=>'<label>'+label+'<select name="'+name+'">'+choices+'</select></label>';
const department=(selected='')=>select('department','Department','<option value="">No department</option>'+model.departments.map(d=>'<option value="'+safe(d.id)+'" '+(d.id===selected?'selected':'')+'>'+safe(d.name)+'</option>').join(''));
function openDialog(kind){
 const c=selected();
 if(kind==='directory'){
 const people=model.directory.filter(p=>p.id!==model.actor.id&&p.status==='active');
 dialog('Staff directory','<label>Search staff<input id="dialog-directory-search" type="search" placeholder="Name, role or department"></label><div class="directory-results">'+people.map(p=>'<button class="directory-person" data-direct="'+safe(p.id)+'" data-person-text="'+safe((p.name+' '+p.role+' '+p.department_name).toLowerCase())+'">'+avatar(p.name,p.online)+'<span>'+safe(p.name)+'<small>'+safe(p.department_name||p.role)+'</small></span></button>').join('')+'</div>');
 }else if(kind==='invite'){
 dialog('Invite staff',form('invite',input('email','Teacher email','email','required')+department(),'Create invitation')+'<p>Invitation links expire after 48 hours and work once for the specified email.</p><div id="invite-result"></div>'+button('Generate new joining code','data-code','secondary')+'<p>Joining-code requests require approval in Staff accounts.</p>'+button('Staff accounts','data-dialog="members"','secondary'));
 }else if(kind==='members'){
 dialog('Staff accounts',model.directory.filter(p=>p.role==='teacher').map(p=>'<div class="staff-account"><strong>'+safe(p.name)+'</strong> '+badge(p.status)+form('member','<input name="member" type="hidden" value="'+safe(p.id)+'">'+select('status','Membership',['active','inactive'].map(s=>'<option '+(s===p.status?'selected':'')+'>'+s+'</option>').join(''))+department(p.department)+'<label class="check"><input type="checkbox" name="groupPermission" '+(p.group_permission?'checked':'')+'> Can create groups</label>','Save account')+'</div>').join('')||'<p>No teacher accounts yet.</p>');
 }else if(kind==='group'){
 dialog('Create a group',form('group',input('name','Group name','text','required maxlength="80"')+input('description','Description','text','maxlength="500"')+'<fieldset><legend>Invite active members</legend>'+model.directory.filter(p=>p.id!==model.actor.id&&p.status==='active').map(p=>'<label class="check"><input type="checkbox" name="members" value="'+safe(p.id)+'">'+safe(p.name)+'</label>').join('')+'</fieldset>','Create group'));
 }else if(kind==='account'){
 dialog('Your account',form('profile','<label>Display name<input name="name" required maxlength="80" value="'+safe(model.actor.name)+'"></label>','Save name')+
 '<p>'+safe(model.actor.email)+'</p>'+button(showArchive?'Hide archived groups':'Show archived groups','data-archive','secondary')+' '+button('Sign out','data-logout','secondary'));
 }else if(kind==='mention'){
 dialog('Mention a staff member',(details?.members??[]).filter(m=>m.id!==model.actor.id&&m.status==='active').map(m=>button(safe(m.name),'data-mention="'+safe(m.id)+'"','quiet')).join('')||'<p>No other members.</p>');
 }else if(kind==='add-member'){
 const seen=new Set((details?.members??[]).map(m=>m.id));
 dialog('Add a group member',form('add-member',select('member','Staff member',opts(model.directory.filter(m=>m.status==='active'&&!seen.has(m.id)))),'Add member'));
 }else if(kind==='settings'&&c){
 dialog('Edit group details',form('settings','<label>Name<input name="name" required value="'+safe(c.name)+'"></label><label>Description<input name="description" value="'+safe(c.description)+'"></label><label>Group image<input type="file" name="image" accept="image/png,image/jpeg,image/gif,image/webp"></label>','Save group'));
 }
}
async function connect(){
 model=await api('workspace');if(!mounted)shell();
 if(!active||!model.conversations.some(c=>c.id===active))active=window.matchMedia('(max-width: 760px)').matches?null:model.conversations[0]?.id??null;
 side();header();compose();info();renderMessages();
 events?.close();
 events=new EventSource('/staff/api/stream');
 events.addEventListener('sync',schedule);
 events.onopen=()=>{document.body.classList.remove('offline');schedule();};
 events.onerror=()=>{
 document.body.classList.add('offline');
 api('status').then(status=>{if(!status.authenticated){model=null;active=null;mode='login';loginScreen();notice('Your staff session ended.');}}).catch(()=>{});
 };
 await synchronize();
}
function schedule(){clearTimeout(messageDelay);messageDelay=setTimeout(()=>void synchronize(),100);}
async function synchronize(){
 if(!mounted||!model)return;
 if(cycle){again=true;return;}
 cycle=true;
 try{
  const snapshot=await api('workspace');
  if(!mounted)return;
  const old=selected(), next=snapshot.conversations.find(c=>c.id===active);
  model=snapshot;side();
  if(active&&!next){clearRoom();header();compose();renderMessages();info();notice('You no longer have access to that conversation.');return;}
  if(JSON.stringify(old&&[old.name,old.description,old.archived,old.image])!==JSON.stringify(next&&[next.name,next.description,next.archived,next.image])){header();compose();}
  const room=active;
  if(!room)return;
  const filters=params()+(query?'&q='+encodeURIComponent(query):'')+(bookmarks?'&bookmarks=1':'');
  const loaded=await api('conversation'+filters);
  if(room!==active||!mounted)return;
  details=loaded;
  const older=before?messages.filter(m=>m.seq<(loaded.messages[0]?.seq??0)):[];const combined=[...older,...loaded.messages];
  if(JSON.stringify(combined)!==JSON.stringify(messages)||$('#message-list').childElementCount===0||$('#message-list').dataset.room!==active){
   messages=combined;hasMore=before?hasMore:loaded.hasMore;
   $('#message-list').dataset.room=active;renderMessages();
  }
  info();
  const indicator=$('#typing');if(indicator){indicator.textContent=loaded.typing.length?loaded.typing.join(', ')+' typing…':'';clearTimeout(dismissedTyping);dismissedTyping=setTimeout(()=>{if($('#typing'))$('#typing').textContent='';},4000);}
  const last=loaded.messages.at(-1);
  if(last&&!document.hidden&&!query&&!bookmarks)void api('read'+params(),{seq:last.seq}).catch(()=>{});
 }catch(error){if(error.status===401){model=null;active=null;mode='login';loginScreen();}else if(error.status!==404)notice(error.message);}
 finally{cycle=false;if(again){again=false;schedule();}}
}
function clearRoom(){
 active=null;details=null;messages=[];query='';bookmarks=false;before=null;hasMore=false;draft='';uploads=[];editing=null;replyTo=null;nonce=null;
}
async function choose(room){
 if(active!==room)clearRoom();
 active=room;side();header();compose();info();renderMessages();await synchronize();
}
async function uploadFile(file,room=active){
 if(file.size>8*1024*1024)throw Error('Choose a file up to 8 MB.');
 const encoded=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(Error('Unable to read the file.'));reader.readAsDataURL(file);});
 return api('upload?conversation='+encodeURIComponent(room),{name:file.name,data:encoded});
}
async function voice(control){
 if(recording){recording.stop();return;}
 if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)throw Error('Voice recording is unavailable here. Use HTTPS or upload an audio file.');
 const stream=await navigator.mediaDevices.getUserMedia({audio:true});
 const rec=new MediaRecorder(stream);
 const room=active,chunks=[];
 recording=rec;control.textContent='Stop recording';
 const timeout=setTimeout(()=>{if(rec.state==='recording')rec.stop();},90000);
 rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
 rec.onstop=async()=>{
 clearTimeout(timeout);recording=null;stream.getTracks().forEach(t=>t.stop());control.textContent='Record voice';
 const ext=rec.mimeType.includes('ogg')?'ogg':rec.mimeType.includes('mp4')?'m4a':'webm';
 if(room===active&&uploads.length<6&&chunks.length)try{uploads.push(await uploadFile(new File(chunks,'voice-message.'+ext,{type:rec.mimeType}),room));composeContext();}catch(error){fail(error);}
 };
 rec.start();
}


document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule();});
document.addEventListener('input',event=>{
 const item=event.target;
 if(item.id==='staff-search'){directory=item.value;side();}
 if(item.id==='dialog-directory-search'){
  const q=item.value.toLowerCase();
  for(const row of document.querySelectorAll('[data-person-text]'))row.hidden=!row.dataset.personText.includes(q);
 }
 if(item.id==='draft'){
  draft=item.value;
  if(active&&Date.now()-lastTyping>2400){lastTyping=Date.now();void api('typing'+params(),{}).catch(()=>{});}
 }
});
document.addEventListener('change',async event=>{
 if(event.target.id!=='files')return;
 const room=active;
 try{
  for(const file of event.target.files){
   if(uploads.length>=6){notice('A message can contain up to six attachments.');break;}
   const stored=await uploadFile(file,room);if(room!==active)break;uploads.push(stored);
  }
  composeContext();
 }catch(error){fail(error);}finally{event.target.value='';}
});
document.addEventListener('submit',async event=>{
 event.preventDefault();if(writeBusy)return;
 const node=event.target, values=new FormData(node), data=Object.fromEntries(values);
 writeBusy=true;
 try{
  if(node.id==='login-form'){
   if(mode==='recover'){await api('recover',data);recoveryCode='';recoveryEmail='';history.replaceState(null,'','/staff/');mode='login';loginScreen();notice('Password updated. Sign in with your new password.');return;}
   const result=await api(mode==='setup'?'setup':mode==='join'?'join':'login',{...data,invitation:invite,...(mode==='login'&&entryRole?{intendedRole:entryRole}:{})});
   if(result.schools){$('#school-selection').innerHTML=select('school','Choose a school',opts(result.schools));return;}
   if(mode==='join'){
    invite='';history.replaceState(null,'','/staff/');
    if(!result.active){mode='login';loginScreen();notice('Request recorded. Your principal must approve it before you sign in.');return;}
   }
   await showHome(true);return;
  }
  if(node.id==='conversation-search'){
   query=String(data.q||'');before=null;hasMore=false;messages=[];$('#message-list').dataset.room='';await synchronize();return;
  }
  if(node.id==='send'){
   const submittedRoom=active, submittedDraft=draft;
   if(editing)await api('message-action'+params(),{id:editing.id,operation:'edit',content:submittedDraft});
   else{
    nonce??=crypto.randomUUID();await api('message'+params(),{content:submittedDraft,nonce,reply:replyTo?.id,attachments:uploads.map(a=>a.id)});
   }
   if(active===submittedRoom){draft='';uploads=[];editing=null;replyTo=null;nonce=null;compose();$('#draft')?.focus();schedule();}return;
  }
  const formType=node.dataset.form;
  if(formType==='invite'){
   const result=await api('invite',data);
   $('#invite-result').innerHTML='<label>Invitation link<input readonly value="'+safe(result.link)+'"></label><p>Share this link privately with the named teacher.</p>';
   return;
  }
  if(formType==='group'){const created=await api('group',{...data,members:values.getAll('members')});await synchronize();await choose(created.id);}
  if(formType==='profile')await api('profile',data);
  if(formType==='member')await api('member',{...data,groupPermission:values.has('groupPermission')});
  if(formType==='add-member')await api('group-member'+params(),{member:data.member,operation:'add'});
  if(formType==='settings'){
   const image=values.get('image'), uploaded=image instanceof File&&image.size?await uploadFile(image):null;
   await api('settings'+params(),{name:data.name,description:data.description,...(uploaded?{image:uploaded.id}:{})});
  }
  if(formType==='forward'){
   await api('message?conversation='+encodeURIComponent(data.target),{forward:data.id,nonce:crypto.randomUUID()});
   notice('Message forwarded.');
  }
  $('#dialog').close();schedule();
 }catch(error){
  const alert=node.querySelector('#login-error');
  if(alert){alert.hidden=false;alert.textContent=error.status===401?'Check your school email and password and try again.':error.message;}
  else fail(error);
 }finally{writeBusy=false;}
});
document.addEventListener('click',async event=>{
 const control=event.target.closest('button');
 if(!control)return;
 const d=control.dataset;
 try{
  if('openHub'in d){showHub(d.openHub||'intake');return;}
  if('workspaceHome'in d||'hubHome'in d){await showHome();return;}
  if('homeSignout'in d){await api('logout',{});closeOps?.();closeOps=null;model=null;currentActor=null;clearRoom();mode='login';loginScreen();return;}
  if('switchContinue'in d){await showHome(true);return;}
  if('switchSignout'in d){await api('logout',{});currentActor=null;model=null;loginScreen();notice('Signed out.');return;}
  if(d.copyText!==undefined){
   try{await navigator.clipboard.writeText(d.copyText);notice('Copied to clipboard.');}
   catch{notice('Copy failed — select and copy manually.');}
   return;
  }
  if(d.useDemo!==undefined){
   const matching=demoAccounts.filter(a=>!entryRole||a.role===entryRole);
   const acc=matching[Number(d.useDemo)];
   const formNode=$('#login-form');
   if(acc&&formNode){
    formNode.elements.email.value=acc.email;
    formNode.elements.password.value=acc.password;
    const err=$('#login-error');if(err)err.hidden=true;
    notice('Demo credentials filled for '+acc.label+'.');
   }
   return;
  }
  if(d.demoLogin!==undefined){
   const matching=demoAccounts.filter(a=>!entryRole||a.role===entryRole);
   const acc=matching[Number(d.demoLogin)];
   if(acc){
    try{
     await api('login',{email:acc.email,password:acc.password,...(entryRole?{intendedRole:entryRole}:{})});
     await showHome(true);
    }catch(err){
     const alert=$('#login-error');
     if(alert){alert.hidden=false;alert.textContent=err.message;}
     else fail(err);
    }
   }
   return;
  }
  if('openOps'in d){showOps(d.openOps==='workflows'?'workflows':'dashboard');return;}
  if('openInstitutional'in d){await showInstitutional();return;}
  if('togglePassword'in d){
   const password=control.form.elements.password;
   password.type=password.type==='password'?'text':'password';
   control.textContent=password.type==='password'?'Show password':'Hide password';
   control.setAttribute('aria-pressed',String(password.type==='text'));
   return;
  }
  if(d.messageTeacher){const room=await api('direct',{member:d.messageTeacher});if(closeOps){closeOps();closeOps=null;}clearRoom();active=room.id;await connect();return;}
  if(d.opsLetter){showOps('leave',d.opsLetter);return;}
  if('openStaff'in d){if(closeOps){closeOps();closeOps=null;}await connect();return;}
  if('hubExit'in d&&closeHub){closeHub();closeHub=null;await connect();return;}
  if(d.hubFileLink){const result=await api('hub/staff-attachment',{id:d.hubFileLink});notice(result.duplicate?'Attachment is already in the Data Hub.':'Attachment queued for analysis.');showHub();return;}
  if(d.mode){mode=d.mode;loginScreen();return;}
  if('close'in d){$('#dialog').close();return;}
  if(d.dialog){openDialog(d.dialog);return;}
  if('notifications'in d){
   const {inbox}=await api('notifications');
   dialog('Notifications',inbox.map(n=>{const c=model.conversations.find(row=>row.id===n.conversation);return c?button(safe(c.name+' · '+statusText(n.kind))+(n.seen?'': ' '+badge('New')),'data-room="'+safe(c.id)+'"','quiet'):' ';}).join('')||'<p>No notifications yet.</p>');return;
  }
  if(d.room){$('#dialog').close();await choose(d.room);return;}
  if(d.direct){const result=await api('direct',{member:d.direct});$('#dialog').close();await synchronize();await choose(result.id);return;}
  if('mobileBack'in d){clearRoom();header();compose();info();renderMessages();side();return;}
  if('details'in d){document.body.classList.toggle('show-info');header();return;}
  if('archive'in d){showArchive=!showArchive;$('#dialog').close();side();return;}
  if('logout'in d){await api('logout',{});$('#dialog').close();model=null;currentActor=null;clearRoom();mode='login';loginScreen();return;}
  if('code'in d){const result=await api('join-code',{});$('#invite-result').innerHTML='<label>New joining code<input readonly value="'+safe(result.code)+'"></label>';return;}
  if('bookmarks'in d){bookmarks=!bookmarks;before=null;query='';messages=[];$('#message-list').dataset.room='';header();await synchronize();return;}
  if('older'in d&&messages.length){
   const loaded=await api('conversation'+params()+'&before='+messages[0].seq+(query?'&q='+encodeURIComponent(query):'')+(bookmarks?'&bookmarks=1':''));
   before=loaded.messages[0]?.seq??messages[0].seq;hasMore=loaded.hasMore;messages=[...loaded.messages,...messages];renderMessages();return;
  }
  if('cancelContext'in d){if(editing){draft='';$('#draft').value='';}editing=null;replyTo=null;composeContext();return;}
  if('unfile'in d){uploads.splice(Number(d.unfile),1);composeContext();return;}
  if('record'in d){await voice(control);return;}
  if(d.mention){draft+=(draft?' ':'')+'@{'+d.mention+'} ';$('#draft').value=draft;$('#dialog').close();$('#draft').focus();return;}
  if(d.setting){
   const current=selected();await api('settings'+params(),{[d.setting]:!(d.setting==='aiEnabled'?current.ai_enabled:current[d.setting])});await synchronize();return;
  }
  if(d.groupMember){await api('group-member'+params(),{member:d.groupMember,operation:d.memberOp});await synchronize();return;}
  if(d.mop){
   const m=messages.find(row=>row.id===d.msg);if(!m)return;
   if(d.mop==='reply'){editing=null;replyTo=m;composeContext();$('#draft')?.focus();return;}
   if(d.mop==='edit'){editing=m;replyTo=null;uploads=[];draft=m.content;compose();$('#draft')?.focus();return;}
   if(d.mop==='react'){
    dialog('Add reaction',['👍','❤️','🎉','👀','✅','🙏'].map(emoji=>button(emoji,'data-msg="'+m.id+'" data-emoji="'+safe(emoji)+'" data-mop="reaction"','secondary')).join(' '));return;
   }
   if(d.mop==='forward'){
    dialog('Forward message',form('forward','<input type="hidden" name="id" value="'+m.id+'">'+select('target','Send to',opts(model.conversations.filter(c=>c.id!==active&&!c.archived&&(c.type!=='announcement'||model.actor.role==='principal')))),'Forward message'));return;
   }
   if(d.mop==='delete'){
    dialog('Delete message','<p>This removes it from the conversation. The school audit retains the prior version.</p>'+button('Delete message','data-msg="'+m.id+'" data-mop="confirm-delete"','danger'));return;
   }
   await api('message-action'+params(),{id:m.id,operation:{reaction:'react','confirm-delete':'delete'}[d.mop]||d.mop,emoji:d.emoji});
   if($('#dialog').open)$('#dialog').close();await synchronize();
  }
 }catch(error){fail(error);}
});
window.addEventListener('hashchange',()=>{const code=new URLSearchParams(location.hash.slice(1)).get('invite');if(code&&code!==invite){invite=code;if(closeOps){closeOps();closeOps=null;}if(closeHub){closeHub();closeHub=null;}mode='join';loginScreen();}});
start();
