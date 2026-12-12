
const base='/staff/api/hub/';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const btn=(label,extra='',style='quiet')=>'<button type="button" class="btn '+style+'" '+extra+'>'+label+'</button>';
const field=(label,name,options='')=>'<label>'+esc(label)+'<input name="'+name+'" '+options+'></label>';
const original=(id,preview=false)=>base+'file?id='+encodeURIComponent(id)+(preview?'&preview=1':'');
const nice=v=>String(v??'').replaceAll('_',' ');
async function api(path,body){
 const res=await fetch(base+path,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
 const result=await res.json();if(!res.ok)throw Error(result.error);return result;
}
async function upload(file,details,progress){
 if(file.size>8*1024*1024)throw Error(file.name+' exceeds 8 MB.');
 const encoded=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=()=>reject(Error('Unable to read file.'));r.readAsDataURL(file);});
 return new Promise((resolve,reject)=>{
  const xhr=new XMLHttpRequest();xhr.open('POST',base+'upload');xhr.setRequestHeader('content-type','application/json');
  xhr.upload.onprogress=e=>{if(e.lengthComputable)progress(e.loaded/e.total);};
  xhr.onerror=()=>reject(Error('Upload could not reach the server.'));
  xhr.onload=()=>{try{const response=JSON.parse(xhr.responseText);if(xhr.status>=200&&xhr.status<300)resolve(response);else reject(Error(response.error));}catch(error){reject(error);}};
  xhr.send(JSON.stringify({name:file.name,data:encoded,...details}));
 });
}
export function mountHub(root,notice,initial='intake'){
 let data=null,section=initial,file=null,selected=new Set(),result=null,kind=null,records=[],referenceRows=[],search='',knowledge=[],mappingKind={},busy=false,closed=false,offset=0;
 const staff=()=>data?.role==='principal';
 const status=word=>'<span class="hub-status">'+esc(nice(word))+'</span>';
 const sec=(label,inner)=>'<section class="hub-box"><h2>'+label+'</h2>'+inner+'</section>';
 const form=(name,content,submit)=>'<form data-hub-form="'+name+'">'+content+'<button class="btn primary">'+submit+'</button></form>';
 const table=(headers,rows)=>'<div class="hub-table"><table><thead><tr>'+headers.map(h=>'<th>'+esc(nice(h))+'</th>').join('')+'</tr></thead><tbody>'+rows+'</tbody></table></div>';
 const options=(entries,selected)=>entries.map(([key,label])=>'<option value="'+esc(key)+'" '+(key===selected?'selected':'')+'>'+esc(label)+'</option>').join('');
 const select=(label,name,choices)=>'<label>'+label+'<select name="'+name+'">'+choices+'</select></label>';
 const names=()=>Object.entries(data.schemas).map(([k,c])=>[k,c.name]);
 async function refresh(render=true){
  const next=await api('workspace');
  if(closed)return;
  data=next;if(!kind)kind=Object.keys(data.schemas)[0];if(render)draw();
 }
 function detail(){
  if(!file)return '';
  let content='<div class="hub-inline">'+status(file.state)+'<a href="'+original(file.id)+'">Download original</a>'+
    (/^(image\/(png|jpeg)|application\/pdf|text\/plain|text\/csv)$/.test(file.mime)?'<a href="'+original(file.id,true)+'" target="_blank" rel="noopener">Preview original</a>':'')+'</div>';
  if(file.error)content+='<p role="alert">'+esc(file.error)+'</p>';
  if(file.data){
   content+=file.data.notes.map(note=>'<p class="hub-note">'+esc(note)+'</p>').join('');
   content+=file.data.blocks.map((block,index)=>{
    const chosen=mappingKind[index]??block.kind??block.suggestion?.kind??'', conf=data.schemas[chosen];
    return '<article class="hub-block"><h3>'+esc(block.label)+'</h3><p>'+esc(block.kind?data.schemas[block.kind].name:'Needs classification')+' · '+block.rowCount+' rows'+(block.confidence?' · '+Math.round(block.confidence*100)+'% mapping confidence':'')+'</p>'+
     (block.question?'<p class="hub-question">'+esc(block.question)+'</p>':'')+
     table(['Row',...block.headers],block.rows.slice(0,8).map(r=>'<tr><td>'+r.line+'</td>'+block.headers.map((_h,i)=>'<td>'+esc(r.cells[i]??'')+'</td>').join('')+'</tr>').join(''))+
     '<details '+(mappingKind[index]!==undefined?'open':'')+'><summary>Review or correct mapping</summary>'+form('mapping','<input type="hidden" name="id" value="'+esc(file.id)+'"><input type="hidden" name="block" value="'+index+'">'+
      select('Detected dataset','kind','<option value="">Choose how to interpret this table</option>'+options(names(),chosen))+
      (conf?'<div class="hub-fields">'+conf.fields.map(f=>select(nice(f)+(conf.required.includes(f)?' *':''),'map_'+f,'<option value="">Leave unmapped</option>'+options(block.headers.map((h,k)=>[String(k),h||'Column '+(k+1)]),String((chosen===block.kind?block.mapping[f]:chosen===block.suggestion?.kind?block.suggestion.mapping[f]:undefined)??'')))).join('')+'</div><label class="hub-check"><input type="checkbox" name="remember"> Remember mapping for this header layout</label>':''),
     'Save mapping')+'</details></article>';
   }).join('');
   if(file.data.text)content+='<details '+(!file.data.blocks.length?'open':'')+'><summary>Extracted document text</summary><pre>'+esc(file.data.text)+'</pre></details>';
  }
  return sec(esc(file.name),content);
 }
 function fileList(){
  const list=data.files.filter(f=>(f.name+' '+f.folder+' '+f.state).toLowerCase().includes(search.toLowerCase()));
  return sec('Intake inbox','<label>Search files<input id="hub-search" type="search" value="'+esc(search)+'" placeholder="Find files, folders or status"></label>'+
   (list.length?table(['Review','File','Status','Uploaded','Actions'],list.map(f=>'<tr><td>'+(staff()&&!f.archived&&['review','partial','imported','knowledge'].includes(f.state)?'<input type="checkbox" aria-label="Select '+esc(f.name)+'" data-hub-pick="'+esc(f.id)+'" '+(selected.has(f.id)?'checked':'')+'>':'')+'</td><td><strong>'+esc(f.name)+'</strong><small>'+esc(f.folder||f.mime)+' · '+Math.ceil(f.bytes/1024)+' KB'+(f.previous?' · updated version':'')+'</small></td><td>'+status(f.archived?'archived':f.state)+'</td><td>'+esc(f.created.slice(0,10))+'</td>'+
    '<td>'+btn('Inspect','data-hub-open="'+esc(f.id)+'"')+(staff()?btn(f.archived?'Restore':'Archive','data-hub-file="'+esc(f.id)+'" data-action="'+(f.archived?'restore':'archive')+'"')+(f.state==='failed'?btn('Retry','data-hub-file="'+esc(f.id)+'" data-action="retry"'):''):'')+'</td></tr>').join('')):'<p>No files available. Upload authorized school information to get started.</p>')+
   (staff()?'<div class="hub-inline">'+btn('Preview selected files','data-hub-action="preview"','secondary')+'<span>'+selected.size+' selected</span></div>':''));
 }
 function review(){
  if(!result)return '';
  const stats=['total','ready','created','unchanged','conflicts','invalid','pending'].map(k=>'<div><strong>'+result[k]+'</strong><small>'+esc(k==='created'?'saved':k)+'</small></div>').join('');
  return sec('Combined import review','<div class="hub-kpis">'+stats+'</div>'+
   (result.rows.length?table(['Source location','Dataset','Record','Status','Validation'],result.rows.map(r=>'<tr><td>'+esc(r.location)+'</td><td>'+esc(data.schemas[r.kind].name)+'</td><td>'+esc(r.identifier)+'</td><td>'+status(r.result)+'</td><td>'+esc(r.errors.join(' · ')||(r.result==='conflict'?'Existing verified values differ.':'—'))+'</td></tr>').join('')):'<p>No structured rows to import. Unstructured text remains in Knowledge.</p>')+
   (result.ready||result.conflicts?form('approve',(result.conflicts?'<label class="hub-check"><input type="checkbox" name="replace"> I reviewed the conflicts and authorize replacing matching official records in this selection.</label>':'')+'<p>Invalid and unresolved rows will remain staged.</p>','Approve validated import'):''));
 }
 function intake(){
  return '<div class="hub-grid">'+sec('Add information',form('upload','<label class="hub-drop">Choose or drop files<input id="hub-files" type="file" name="files" multiple accept=".csv,.xls,.xlsx,.pdf,.docx,.txt,.jpg,.jpeg,.png,.tiff,.tif,.json,.html"></label>'+
   field('Description (optional)','description','maxlength="850"')+field('Folder (optional)','folder','maxlength="100"')+
   select('Previous file version (optional)','previous','<option value="">New source file</option>'+options(data.files.filter(f=>!f.archived).map(f=>[f.id,f.name])))+
   '<div id="hub-progress" role="status"></div>','Upload and analyze'))+
   sec('Enter information manually',form('manual',select('Dataset','kind',options(names(),kind))+
    '<div class="hub-fields">'+data.schemas[kind].fields.map(f=>field(nice(f),'v_'+f,data.schemas[kind].required.includes(f)?'required':'')).join('')+'</div>','Stage record for review'))+'</div>'+
   '<div id="hub-file-list">'+fileList()+'</div>'+review()+detail();
 }
 function template(){
  const headers={students:['Admission Number','Student Name','Grade','Section','Guardian Name','Enrollment Date'],teachers:['Teacher ID','Teacher Name','Department','Subject','Qualification'],attendance:['Admission Number','Date','Period','Attendance Status'],marks:['Admission Number','Subject','Examination','Marks','Maximum Marks'],timetable:['Teacher ID','Grade','Section','Subject','Day','Start Time','End Time','Room'],fees:['Invoice ID','Admission Number','Amount','Currency','Payment Date','Payment Status'],resources:['Asset ID','Asset Name','Category','Quantity','Location'],academics:['Lesson ID','Title','Subject','Kind','Date','Notes']};
  const sample=headers[kind];if(!sample)return;
  const url=URL.createObjectURL(new Blob([sample.join(',')+'\r\n'],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');link.href=url;link.download=kind+'-blank-template.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 function recordsView(){
  const fields=[...new Set(['identifier',...data.schemas[kind].fields])];
  return sec('Operational records',form('record-select',select('Dataset','kind',options(names(),kind)),'Show records')+'<div class="hub-inline"><a href="'+base+'export?kind='+esc(kind)+'">Export CSV</a>'+btn('Enter record','data-hub-tab="intake"')+btn('Download blank template','data-hub-action="template"')+'</div>'+
   (records.length?table([...fields,'Provenance','Actions'],records.map(row=>'<tr>'+fields.map(f=>'<td>'+esc(row[f])+'</td>').join('')+'<td><a href="'+original(row.source)+'">Source</a><small>'+esc(row.updated)+'</small></td><td>'+btn('Archive','data-hub-record="'+esc(row.identifier)+'"')+'</td></tr>').join('')):'<p>No approved '+esc(data.schemas[kind].name.toLowerCase())+' records found for this school.</p>')+
   '<div class="hub-inline">'+(offset?btn('Previous page','data-hub-action="previous"'):'')+(records.length===100?btn('Next page','data-hub-action="next"'):'')+'</div>');
 }
 function readiness(){
  const fields={schoolName:'School name',board:'Education board',academicYear:'Academic year',departments:'Departments',grades:'Grades',sections:'Class sections',subjects:'Subjects',hours:'Operating hours',workingDays:'Working days',calendar:'Academic calendar reference',timezone:'Institutional timezone (IANA)',policies:'School policies'};
  return sec('Data readiness','<p>Counts come from validated operational records belonging to this school.</p><div class="hub-kpis">'+Object.entries(data.counts).map(([k,item])=>'<div><strong>'+esc(item?.count??'Restricted')+'</strong><small>'+esc(data.schemas[k].name)+'</small><small>'+esc(item?.count?'Updated '+item.updated.slice(0,10):item?'Missing information':'Principal access')+'</small></div>').join('')+'</div>')+
   (staff()?sec('School onboarding',form('profile','<div class="hub-fields">'+Object.entries(fields).map(([key,label])=>field(label,key,'value="'+esc(data.profile[key]??'')+'" '+(key==='timezone'?'required placeholder="Asia/Kolkata"':''))).join('')+'</div>','Save school information')):'');
 }
 function sources(){
  return sec('Connect an authorized export',form('source',field('Source name','name','required')+field('HTTPS export URL','url','type="url" required')+
   field('Polling interval in minutes','interval','type="number" min="5" max="10080" value="60" required')+field('Server credential reference (optional)','credential')+
   '<p>Supports allowlisted CSV, Excel, flat JSON, PDF, and structured HTML. New data is staged for review.</p>','Connect source'))+
   sec('Connected sources',data.sources.length?table(['Source','Status','Last check','Actions'],data.sources.map(s=>'<tr><td>'+esc(s.name)+'<small>'+esc(s.url)+'</small></td><td>'+status(s.status)+(s.error?'<small>'+esc(s.error)+'</small>':'')+'</td><td>'+esc(s.checked??'Not checked')+'</td><td>'+btn(s.enabled?'Fetch now':'Reconnect','data-hub-source="'+s.id+'" data-action="'+(s.enabled?'fetch':'reconnect')+'"')+(s.enabled?btn('Disconnect','data-hub-source="'+s.id+'" data-action="disconnect"'):'')+'</td></tr>').join('')):'<p>No sources configured.</p>');
 }
 function renderKnowledge(){
  return sec('Institutional knowledge',form('knowledge',field('Search extracted documents','q','type="search"'),'Search')+
    (knowledge.length?knowledge.map(f=>'<article class="hub-block"><h3>'+esc(f.name)+'</h3><p>'+esc(f.text.slice(0,450))+'</p>'+btn('Inspect source','data-hub-open="'+esc(f.id)+'"')+'</article>').join(''):'<p>No matching extracted documents.</p>'))+detail();
 }
 function history(){
  return sec('Import history',data.imports.length?table(['Time','Saved','Unchanged','Conflicts','Invalid','Unresolved'],data.imports.map(item=>{const r=JSON.parse(item.result);return '<tr><td>'+esc(item.created)+'</td>'+['created','unchanged','conflicts','invalid','pending'].map(k=>'<td>'+r[k]+'</td>').join('')+'</tr>';}).join('')):'<p>No completed imports.</p>');
 }
 function referenceView(){
  return  sec('Public reference data','<p>World Bank primary school enrollment (% gross), India. Aggregate observations kept separate from your school records.</p>'+
   data.references.map(r=>'<p><strong>'+r.count+' observations</strong> · '+r.first_year+'–'+r.last_year+' · Retrieved '+esc(r.retrieved)+' · <a href="'+esc(r.url)+'" rel="noopener" target="_blank">Original source</a></p>').join('')+
   (staff()?btn('Refresh public reference data','data-hub-action="reference"','secondary'):'')+(referenceRows.length?table(['Year','Country','Indicator','Value (%)'],referenceRows.map(row=>'<tr><td>'+esc(row.year)+'</td><td>'+esc(row.country)+'</td><td>'+esc(row.indicator)+'</td><td>'+esc(Number(row.value).toFixed(2))+'</td></tr>').join('')):''));
 }

 function draw(){
  if(closed||!data)return;
  const tabs=[['intake','Intake'],['readiness','Readiness'],['reference','Public data'],...(staff()?[['records','Datasets'],['sources','Sources'],['knowledge','Knowledge'],['history','History']]:[])];
  root.innerHTML='<header class="hub-head"><div><h1>Universal Data Hub</h1><p>Upload, review and organize authorized school information.</p></div><div class="hub-inline">'+btn('School home','data-hub-home','secondary')+btn('Staff communication','data-hub-exit','secondary')+'</div></header>'+
   '<nav class="hub-tabs" aria-label="Data Hub">'+tabs.map(([key,label])=>btn(label,'data-hub-tab="'+key+'" aria-current="'+(key===section?'page':'false')+'"',key===section?'primary':'quiet')).join('')+'</nav>'+
   '<main class="hub-content">'+(section==='intake'?intake():section==='readiness'?readiness():section==='records'?recordsView():section==='sources'?sources():section==='knowledge'?renderKnowledge():section==='reference'?referenceView():history())+'</main>';
  root.querySelector('.hub-drop')?.addEventListener('dragover',e=>e.preventDefault());
  root.querySelector('.hub-drop')?.addEventListener('drop',e=>{e.preventDefault();const field=root.querySelector('#hub-files');if(field&&e.dataTransfer.files.length)field.files=e.dataTransfer.files;});
 }
 const getRecords=async()=>{records=(await api('records?kind='+encodeURIComponent(kind)+'&offset='+offset)).rows;};
 const inspect=async(id)=>{file=await api('extraction?id='+encodeURIComponent(id));mappingKind={};};
 async function onClick(e){
  const control=e.target.closest('button');
  if(!control||busy||!data)return;
  const d=control.dataset;
  try{
   if(d.hubTab){section=d.hubTab;result=null;file=null;offset=0;if(section==='records')await getRecords();if(section==='knowledge')knowledge=await api('knowledge');if(section==='reference')referenceRows=await api('reference');draw();}
   if(d.hubOpen){await inspect(d.hubOpen);draw();root.querySelector('.hub-content')?.lastElementChild?.scrollIntoView({block:'nearest'});}
   if(d.hubFile){await api('file-action',{id:d.hubFile,action:d.action});selected.delete(d.hubFile);file=null;await refresh();}
   if(d.hubSource){await api('source-action',{id:d.hubSource,action:d.action});await refresh();}
   if(d.hubRecord&&confirm('Archive this official record?')){await api('record-archive',{kind,identifier:d.hubRecord});await getRecords();await refresh();}
   if(d.hubAction==='template')template();
   if(d.hubAction==='preview'){result=await api('preview',{files:[...selected]});draw();root.querySelector('.hub-kpis')?.scrollIntoView({block:'nearest'});}
   if(d.hubAction==='reference'){const r=await api('reference-refresh',{});notice('Stored '+r.count+' validated public observations.');referenceRows=await api('reference');await refresh();}
   if(d.hubAction==='previous'||d.hubAction==='next'){offset+=d.hubAction==='next'?100:-100;await getRecords();draw();}
  }catch(err){notice(err.message);}
 }
 async function onSubmit(e){
  if(!e.target.dataset.hubForm)return;
  e.preventDefault();if(busy)return;
  const values=new FormData(e.target), raw=Object.fromEntries(values), action=e.target.dataset.hubForm;
  busy=true;
  try{
   if(action==='upload'){
    const files=Array.from(root.querySelector('#hub-files').files);
    if(!files.length||files.length>20)throw Error('Choose between 1 and 20 files.');
    const line=root.querySelector('#hub-progress');let count=0;const errors=[];
    for(const [i,file] of files.entries()){
     line.textContent='Uploading '+(i+1)+' of '+files.length+' · '+file.name;
     try{const r=await upload(file,{description:raw.description,folder:raw.folder,previous:raw.previous},p=>{line.textContent=file.name+' · '+Math.round(p*100)+'%';});if(staff())selected.add(r.id);count++;}catch(err){errors.push(file.name+': '+err.message);}
    }
    notice(count+' saved or already stored. '+(errors.length?errors.join(' · '):'Processing continues on the server.'));
   }
   if(action==='manual'){
    const values=Object.fromEntries(Object.entries(raw).filter(([k])=>k.startsWith('v_')).map(([k,v])=>[k.slice(2),v]));
    const r=await api('manual',{kind:raw.kind,values});if(staff())selected.add(r.id);notice('Record staged for review.');
   }
   if(action==='mapping'){
    const mapping=Object.fromEntries(Object.entries(raw).filter(([k,v])=>k.startsWith('map_')&&v!=='').map(([k,v])=>[k.slice(4),Number(v)]));
    await api('mapping',{id:raw.id,block:Number(raw.block),kind:raw.kind,mapping,remember:values.has('remember')});
    await inspect(raw.id);result=null;notice('Mapping saved.');
   }
   if(action==='approve'){result=await api('approve',{files:[...selected],replace:values.has('replace')});notice(result.created+' records saved.');}
   if(action==='profile'){await api('profile',raw);notice('School information saved.');}
   if(action==='source'){await api('source',raw);notice('Source queued for retrieval.');}
   if(action==='record-select'){kind=raw.kind;offset=0;await getRecords();}
   if(action==='knowledge')knowledge=await api('knowledge?q='+encodeURIComponent(raw.q));
   await refresh();
  }catch(err){notice(err.message);}finally{busy=false;}
 }
 function onInput(e){
  if(e.target.id!=='hub-search')return;
  search=e.target.value;
  const wrapper=root.querySelector('#hub-file-list');
  wrapper.innerHTML=fileList();
  root.querySelector('#hub-search')?.focus();
 }
 function onChange(e){
  const target=e.target;
  if(target.dataset.hubPick){
   if(target.checked)selected.add(target.dataset.hubPick);else selected.delete(target.dataset.hubPick);
   result=null;draw();
  }else if(target.name==='kind'&&target.form?.dataset.hubForm==='mapping'){
   mappingKind[Number(target.form.elements.block.value)]=target.value;draw();
  }else if(target.name==='kind'&&target.form?.dataset.hubForm==='manual'){kind=target.value;draw();}
 }
 root.addEventListener('click',onClick);root.addEventListener('submit',onSubmit);root.addEventListener('input',onInput);root.addEventListener('change',onChange);
 root.innerHTML='<p class="hub-loading">Loading the Data Hub…</p>';
 void (async()=>{await refresh(false);if(closed)return;if(section==='records'&&staff())await getRecords();if(section==='reference')referenceRows=await api('reference');if(section==='records'&&!staff()||section==='sources'&&!staff())section='intake';draw();})().catch(e=>{root.innerHTML='<p class="hub-loading" role="alert">'+esc(e.message)+'</p>'+btn('Staff communication','data-hub-exit');});
 const timer=setInterval(async()=>{
  if(closed||busy||!data)return;
  try{
   const old=JSON.stringify([data.files,data.sources]);await refresh(false);
   if(!closed&&old!==JSON.stringify([data.files,data.sources])){
    if(section==='intake'){
     const wrapper=root.querySelector('#hub-file-list');
     if(wrapper&&!root.querySelector('#hub-search')?.matches(':focus'))wrapper.innerHTML=fileList();
    }
    if(section==='sources'&&!root.contains(document.activeElement))draw();
   }
  }catch{}
 },2200);
 return ()=>{closed=true;clearInterval(timer);root.removeEventListener('click',onClick);root.removeEventListener('submit',onSubmit);root.removeEventListener('input',onInput);root.removeEventListener('change',onChange);};
}

