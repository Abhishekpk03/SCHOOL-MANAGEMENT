import type {Reasoner} from './agents-model.ts';
import {configuredClassifier} from './hub-classify.ts';

import type {IncomingMessage,ServerResponse} from 'node:http';
import type {DatabaseSync,SQLInputValue} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {Worker} from 'node:worker_threads';
import {schemas,kinds,normalize,rowKey,suggest,type Kind,type Block,type Extraction} from './hub-data.ts';
import {retrieve,sourceUrl,publicReference} from './hub-source.ts';
type Row=Record<string,any>;
type Actor={id:string;school:string;role:string};
type Access={identity:(req:IncomingMessage)=>Actor|undefined; attachment:(actor:Actor,id:string)=>Row|undefined; origin:(req:IncomingMessage)=>string};
const limit=8*1024*1024;
const validExt:Record<string,string>={csv:'text/csv',xls:'application/vnd.ms-excel',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',pdf:'application/pdf',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',txt:'text/plain',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',tif:'image/tiff',tiff:'image/tiff',json:'application/json',html:'text/html'};
const id=()=>crypto.randomUUID(), now=()=>new Date().toISOString();
const text=(v:unknown,n=140)=>typeof v==='string'?v.trim().slice(0,n):'';
const sha=(body:Buffer|string)=>createHash('sha256').update(body).digest('hex');
const signature=(headers:string[])=>sha(JSON.stringify(headers.map(h=>h.trim().toLowerCase())));
class HubError extends Error{status:number;constructor(message:string,status=400){super(message);this.status=status;}}
function check(condition:unknown,message:string,status=400):asserts condition{if(!condition)throw new HubError(message,status);}
async function requestBody(req:IncomingMessage,max=65536){
 const parts:Buffer[]=[];let n=0;
 for await(const item of req){const value=Buffer.from(item);n+=value.length;check(n<=max,'Request exceeds the allowed size.',413);parts.push(value);}
 try{const parsed=JSON.parse(Buffer.concat(parts).toString('utf8')||'{}');check(parsed&&typeof parsed==='object'&&!Array.isArray(parsed),'Expected one JSON object.');return parsed as Row;}
 catch{throw new HubError('Invalid request body.');}
}
export function extractionJob(name:string,bytes:Buffer){
 return new Promise<Extraction>((resolve,reject)=>{
  const worker=new Worker(new URL('./hub-parser.ts',import.meta.url),{workerData:{name,bytes},resourceLimits:{maxOldGenerationSizeMb:192}});
  const timer=setTimeout(()=>{reject(Error('Extraction time limit exceeded. Try a smaller file.'));void worker.terminate();},90000);
  worker.once('message',msg=>{clearTimeout(timer);if(msg.error)reject(Error(msg.error));else resolve(msg.result);void worker.terminate();});
  worker.once('error',error=>{clearTimeout(timer);reject(error);});
  worker.once('exit',code=>{clearTimeout(timer);if(code)reject(Error('Extraction process stopped.'));});
 });
}
export function createHub(db:DatabaseSync,access:Access,options:{hosts?:string[];request?:typeof retrieve;reasoner?:Reasoner}={}){
 db.exec(readFileSync(new URL('./hub-schema.sql',import.meta.url),'utf8'));
 const get=(sql:string,...args:SQLInputValue[])=>db.prepare(sql).get(...args) as Row|undefined;
 const all=(sql:string,...args:SQLInputValue[])=>db.prepare(sql).all(...args) as Row[];
 const run=(sql:string,...args:SQLInputValue[])=>db.prepare(sql).run(...args);
 const tx=<T>(fn:()=>T):T=>{db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v;}catch(err){db.exec('ROLLBACK');throw err;}};
 const admin=(a:Actor)=>check(a.role==='principal','Principal approval is required.',403);
 const event=(actor:Actor,kind:string,entity:string,payload:unknown={})=>run('INSERT INTO hub_events(school,actor,kind,entity,payload,created) VALUES (?,?,?,?,?,?)',actor.school,actor.id,kind,entity,JSON.stringify(payload),now());
 const read=(a:Actor,f:Row)=>!f.staff_attachment||Boolean(access.attachment(a,f.staff_attachment));
 function saved(a:Actor,name:string,blob:Buffer,settings:Row={}){
  const ext=name.split('.').at(-1)?.toLowerCase()??'', mime=validExt[ext];
  check(mime&&blob.length&&blob.length<=limit,'Choose a supported file up to 8 MB.',415);
  const rules:Record<string,()=>boolean>={
   pdf:()=>blob.subarray(0,5).toString()==='%PDF-',docx:()=>blob.subarray(0,2).toString()==='PK',xlsx:()=>blob.subarray(0,2).toString()==='PK',
   xls:()=>blob.subarray(0,4).equals(Buffer.from([208,207,17,224])),
   png:()=>blob.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),
   jpg:()=>blob[0]===255&&blob[1]===216,jpeg:()=>blob[0]===255&&blob[1]===216,
   tif:()=>['49492a00','4d4d002a'].includes(blob.subarray(0,4).toString('hex')),tiff:()=>['49492a00','4d4d002a'].includes(blob.subarray(0,4).toString('hex'))
  };
  if(rules[ext])check(rules[ext](),'The file signature does not match its extension.',415);
  if(settings.previous)check(get('SELECT 1 FROM hub_files WHERE id=? AND school=?',settings.previous,a.school),'File version not found.',404);
  const checksum=sha(blob);
  const existing=get('SELECT id FROM hub_files WHERE school=? AND checksum=? AND staff_attachment IS ? AND (?=1 OR uploader=?)',a.school,checksum,settings.staff??null,a.role==='principal'?1:0,a.id);
  if(existing)return {id:existing.id,duplicate:true};
  const key=id(), at=now();
  run('INSERT INTO hub_files(id,school,uploader,name,mime,bytes,checksum,blob,staff_attachment,source,previous,description,folder,state,created,updated) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
   key,a.school,a.id,name,mime,blob.length,checksum,settings.staff?null:blob,settings.staff??null,settings.source??null,settings.previous||null,text(settings.description,850),text(settings.folder,100),'queued',at,at);
  event(a,'SOURCE_SAVED',key,{bytes:blob.length});return {id:key,duplicate:false};
 }
 const allowed=options.hosts??[], request=options.request??retrieve;
 const classify=configuredClassifier(options.reasoner);
 const exists=(school:string,kind:'students'|'teachers',value:string)=>get('SELECT 1 FROM hub_'+kind+' WHERE school=? AND identifier=? AND archived=0',school,value);
 const visibleFiles=(a:Actor)=>all('SELECT id,school,uploader,name,mime,bytes,checksum,staff_attachment,source,previous,description,folder,state,created,updated,archived,error FROM hub_files WHERE school=? AND (?=1 OR uploader=?) ORDER BY created DESC LIMIT 200',a.school,a.role==='principal'?1:0,a.id).filter(f=>read(a,f));
 function fileFor(a:Actor,key:unknown){
  const f=get('SELECT * FROM hub_files WHERE id=? AND school=?',String(key??''),a.school);
  check(f&&(a.role==='principal'||f.uploader===a.id)&&read(a,f),'File unavailable.',404);return f;
 }
 function workspace(a:Actor){
  const files=visibleFiles(a);
  const counts=Object.fromEntries(kinds.map(k=>[k,a.role==='principal'?get('SELECT count(*) count,max(updated) updated FROM hub_'+k+' WHERE school=? AND archived=0',a.school):null]));
  return {role:a.role,profile:JSON.parse(get('SELECT settings FROM hub_profile WHERE school=?',a.school)?.settings??'{}'),files,counts,schemas,
   sources:a.role==='principal'?all('SELECT id,name,url,interval,next,enabled,status,checked,error FROM hub_sources WHERE school=? ORDER BY name',a.school):[],
   imports:a.role==='principal'?all('SELECT id,files,result,created FROM hub_imports WHERE school=? ORDER BY created DESC LIMIT 25',a.school):[],
   references:all('SELECT indicator,country,count(*) count,min(year) first_year,max(year) last_year,max(retrieved) retrieved,max(url) url FROM hub_reference GROUP BY indicator,country'),
   storage:files.reduce((total,f)=>total+f.bytes,0)};
 }

 type Candidate={file:Row;block:Block;kind:Kind;line:number;cells:string[];values:Record<string,any>;errors:string[];identifier:string};
 function collect(a:Actor,ids:string[]){
  const staged=ids.map(key=>fileFor(a,key));
  check(staged.every(f=>!f.archived&&['review','imported','partial','knowledge'].includes(f.state)),'Select extracted, unarchived files.');
  const candidates:Candidate[]=[];let pending=0;
  for(const f of staged){
   const data=JSON.parse(f.extraction??'{"blocks":[]}') as Extraction;
   for(const block of data.blocks){
    if(!block.kind){pending+=block.rows.length;continue;}
    for(const row of block.rows){
     const result=normalize(block.kind,row.cells,block.mapping);
     candidates.push({file:f,block,kind:block.kind,line:row.line,cells:row.cells,identifier:rowKey(block.kind,result.values),...result});
    }
   }
  }
  candidates.sort((a,b)=>schemas[a.kind].rank-schemas[b.kind].rank);
  const incoming=new Set(candidates.filter(c=>['students','teachers'].includes(c.kind)&&!c.errors.length).map(c=>c.kind+':'+c.identifier));
  const seen=new Map<string,string>();
  for(const c of candidates){
   const v=c.values,key=c.kind+':'+c.identifier;
   if(seen.has(key))c.errors.push(seen.get(key)===JSON.stringify(v)?'Duplicate row in this intake':'Conflicting duplicate in this intake');
   else seen.set(key,JSON.stringify(v));
   if(v.student&&!incoming.has('students:'+v.student)&&!exists(a.school,'students',v.student))c.errors.push('Unknown student identifier: '+v.student);
   if(v.teacher&&!incoming.has('teachers:'+v.teacher)&&!exists(a.school,'teachers',v.teacher))c.errors.push('Unknown teacher identifier: '+v.teacher);
   if(v.member&&!get("SELECT 1 FROM staff_members WHERE school=? AND id=? AND role='teacher'",a.school,v.member))c.errors.push('Unknown teacher account membership');
  }
  return {candidates,staged,pending};
 }
 function importBatch(a:Actor,ids:string[],approve:boolean,replace:boolean){
  admin(a);
  const {candidates,staged,pending}=collect(a,ids);
  const summaries:Row[]=[];
  const timetablePlans:Row[]=[];
  let created=0,unchanged=0,conflicts=0,invalid=0;
  for(const c of candidates){
   const {values:v,kind,identifier}=c;
   const old=get('SELECT * FROM hub_'+kind+' WHERE school=? AND identifier=?',a.school,identifier);
   const fields=schemas[kind].fields.filter(field=>field!=='identifier');
   const same=old&&fields.every(field=>old[field]===v[field]);
   if(kind==='timetable'&&!c.errors.length){
    const clash=get('SELECT 1 FROM hub_timetable WHERE school=? AND identifier<>? AND archived=0 AND day=? AND start<? AND end>? AND (teacher=? OR (class=? AND section=?) OR (room IS NOT NULL AND room=?))',a.school,identifier,v.day,v.end,v.start,v.teacher,v.class,v.section,v.room);
    if(clash||timetablePlans.some(p=>p.day===v.day&&p.start<v.end&&p.end>v.start&&(p.teacher===v.teacher||p.class===v.class&&p.section===v.section||p.room&&p.room===v.room)))c.errors.push('Timetable conflicts with a teacher, class or room slot.');
   }
   if(approve&&v.student&&!exists(a.school,'students',v.student))c.errors.push('Student master was not approved.');
   if(approve&&v.teacher&&!exists(a.school,'teachers',v.teacher))c.errors.push('Teacher master was not approved.');
   let result='ready';
   if(c.errors.length){invalid++;result='invalid';}
   else if(same&&!old.archived){unchanged++;result='unchanged';}
   else if(old&&!replace){conflicts++;result='conflict';}
   else if(approve){
    if(v.class&&v.section)run('INSERT OR IGNORE INTO hub_classes VALUES (?,?,?)',a.school,v.class,v.section);
    if(v.subject)run('INSERT OR IGNORE INTO hub_subjects VALUES (?,?)',a.school,v.subject);
    const columns=['school','identifier',...fields,'source','updated','archived'];
    run('INSERT INTO hub_'+kind+'('+columns.join(',')+') VALUES ('+columns.map(()=>'?').join(',')+') ON CONFLICT(school,identifier) DO UPDATE SET '+columns.slice(2).map(field=>field+'=excluded.'+field).join(','),
     a.school,identifier,...fields.map(field=>v[field]??null),c.file.id,now(),0);
    run('INSERT INTO hub_versions(school,kind,identifier,actor,source,location,original,old,next,created) VALUES (?,?,?,?,?,?,?,?,?,?)',
     a.school,kind,identifier,a.id,c.file.id,c.block.label+' · row '+c.line,JSON.stringify(c.cells),old?JSON.stringify(old):null,JSON.stringify(v),now());
    created++;result='saved';
   }
   if(kind==='timetable'&&['saved','ready'].includes(result))timetablePlans.push(v);
   summaries.push({file:c.file.id,location:c.block.label+' · row '+c.line,kind,identifier,result,errors:c.errors,values:v});
  }
  const result={created,unchanged,conflicts,invalid,pending,total:candidates.length,ready:summaries.filter(s=>s.result==='ready').length,rows:summaries.slice(0,300)};
  if(approve){
   for(const f of staged)if(f.state!=='knowledge')run('UPDATE hub_files SET state=?,updated=? WHERE id=?',invalid||conflicts||pending?'partial':'imported',now(),f.id);
   const batch=id();run('INSERT INTO hub_imports VALUES (?,?,?,?,?,?)',batch,a.school,a.id,JSON.stringify(ids),JSON.stringify({...result,rows:undefined}),now());
   event(a,'IMPORT_APPROVED',batch,{created,unchanged,conflicts,invalid,pending});
  }
  return result;
 }
 async function pull(source:Row){
  if(!get("SELECT 1 FROM staff_members WHERE id=? AND school=? AND status='active' AND role='principal'",source.owner,source.school)){
   run("UPDATE hub_sources SET enabled=0,status='failed',error='Owner account is inactive or unavailable' WHERE id=?",source.id);return;
  }
  try{
   const response=await request(source.url,{allowed,etag:source.etag??undefined,lastModified:source.last_modified??undefined,
    authorization:source.credential_ref&&process.env[source.credential_ref]?'Bearer '+process.env[source.credential_ref]:undefined});
   tx(()=>{
    if(response.status===200){
     const explicit=new URL(source.url).pathname.split('/').at(-1)??'';
     const extension=Object.keys(validExt).find(e=>explicit.toLowerCase().endsWith('.'+e));
     const inferred=response.type.includes('json')?'json':response.type.includes('csv')?'csv':response.type.includes('html')?'html':response.type.includes('pdf')?'pdf':response.type.includes('spreadsheet')?'xlsx':undefined;
     const ext=extension??inferred;
     check(ext,'Unsupported export response. Use an authorized CSV, Excel, JSON, PDF or HTML endpoint.');
     const old=get('SELECT id FROM hub_files WHERE school=? AND source=? ORDER BY created DESC LIMIT 1',source.school,source.id);
     saved({id:source.owner,school:source.school,role:'principal'},source.name+'.'+ext,response.bytes,{source:source.id,previous:old?.id});
    }
    run("UPDATE hub_sources SET status=?,checked=?,error=NULL,etag=COALESCE(?,etag),last_modified=COALESCE(?,last_modified) WHERE id=?",
     response.status===304?'unchanged':'retrieved',now(),response.etag??null,response.lastModified??null,source.id);
    event({id:source.owner,school:source.school,role:'principal'},'SOURCE_SYNC_CHECKED',source.id,{status:response.status});
   });
  }catch(error){
   run("UPDATE hub_sources SET status='failed',error=?,checked=? WHERE id=?",error instanceof Error?error.message:'Retrieval failed.',now(),source.id);
   event({id:source.owner,school:source.school,role:'principal'},'SOURCE_SYNC_FAILED',source.id);
  }
 }
 let working=false;
 async function step(){
  if(working)return false;
  working=true;
  try{
   const source=get('SELECT * FROM hub_sources WHERE enabled=1 AND next<=? ORDER BY next LIMIT 1',Date.now());
   if(source&&run("UPDATE hub_sources SET status='fetching',next=? WHERE id=? AND next=?",Date.now()+source.interval*60000,source.id,source.next).changes){await pull(source);return true;}
   const f=get("SELECT id,school,uploader,name,mime,staff_attachment,attempt FROM hub_files WHERE archived=0 AND (state='queued' OR (state='processing' AND lease<=?)) ORDER BY created LIMIT 1",Date.now());
   if(!f)return false;
   if(f.attempt>=3){run("UPDATE hub_files SET state='failed',error='Extraction retry limit reached.' WHERE id=?",f.id);return true;}
   const lock=run("UPDATE hub_files SET state='processing',attempt=attempt+1,updated=?,lease=? WHERE id=? AND (state='queued' OR (state='processing' AND lease<=?))",now(),Date.now()+120000,f.id,Date.now());
   if(!lock.changes)return false;
   try{
    const owner=get("SELECT id,school,role FROM staff_members WHERE id=? AND school=? AND status='active'",f.uploader,f.school) as Actor|undefined;
    check(owner,'The uploading account is no longer active.');
    const blob=f.staff_attachment?access.attachment(owner,f.staff_attachment)?.body:get('SELECT blob FROM hub_files WHERE id=?',f.id)?.blob;
    check(blob,'Original file is unavailable to the uploading account.');
    const data=await extractionJob(f.name,Buffer.from(blob));
    for(const block of data.blocks){
     const remembered=get('SELECT kind,mapping FROM hub_mappings WHERE school=? AND signature=?',f.school,signature(block.headers));
     if(remembered){block.kind=remembered.kind;block.mapping=JSON.parse(remembered.mapping);block.confidence=1;delete block.question;}
    }
    if(classify)for(const block of data.blocks.filter(b=>!b.kind).slice(0,2))await classify(block);
    run("UPDATE hub_files SET state=?,extraction=?,lease=NULL,updated=?,error=NULL WHERE id=? AND archived=0",data.blocks.length||!data.text?'review':'knowledge',JSON.stringify(data),now(),f.id);
    event(owner,'EXTRACTION_READY',f.id,{tables:data.blocks.length});
   }catch(error){run("UPDATE hub_files SET state='failed',lease=NULL,error=?,updated=? WHERE id=? AND archived=0",error instanceof Error?error.message:'Processing failed.',now(),f.id);}
   return true;
  }finally{working=false;}
 }
 async function publicData(){
  let result:{bytes:Buffer};
  if(options.request)result=await request(publicReference,{allowed:['api.worldbank.org']});
  else{
   const response=await fetch(publicReference,{signal:AbortSignal.timeout(12000),redirect:'error'});
   check(response.ok&&response.body,'Public reference retrieval failed: HTTP '+response.status+'.',502);
   const parts:Buffer[]=[];let size=0;
   for await(const part of response.body as any){size+=part.length;check(size<1024*1024,'Reference response exceeds the expected limit.',502);parts.push(Buffer.from(part));}
   result={bytes:Buffer.concat(parts)};
  }
  const envelope=JSON.parse(result.bytes.toString('utf8'));
  check(Array.isArray(envelope)&&Array.isArray(envelope[1]),'Unexpected public reference format.');
  const values=envelope[1].filter((row:Row)=>row.countryiso3code==='IND'&&row.indicator?.id==='SE.PRM.ENRR'&&/^\d{4}$/.test(row.date)&&typeof row.value==='number'&&Number.isFinite(row.value));
  check(values.length,'No valid educational observations were returned.');
  tx(()=>{for(const row of values)run('INSERT INTO hub_reference VALUES (?,?,?,?,?,?) ON CONFLICT(indicator,country,year) DO UPDATE SET value=excluded.value,retrieved=excluded.retrieved,url=excluded.url',
   'SE.PRM.ENRR','IND',Number(row.date),row.value,now(),publicReference);});
  return {count:values.length};
 }

 const rate=new Map<string,{count:number;until:number}>();
 async function handle(req:IncomingMessage,res:ServerResponse,url:URL){
  const route=url.pathname.slice('/staff/api/hub/'.length);
  const send=(code:number,body:unknown)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(body));};
  try{
   const origin=access.origin(req);
   let a=access.identity(req);
   check(a&&['principal','teacher'].includes(a.role),'Sign in with an active school staff account.',401);
   if(req.method==='GET'){
    if(route==='workspace')return send(200,workspace(a));
    if(route==='file'){
     const f=fileFor(a,url.searchParams.get('id'));
     const data=f.staff_attachment?access.attachment(a,f.staff_attachment)?.body:f.blob;
     check(data,'Original file unavailable.',404);
     const inline=url.searchParams.get('preview')==='1'&&/^(image\/(png|jpeg)|application\/pdf|text\/plain|text\/csv)$/.test(f.mime);
     const disposition=(inline?'inline':'attachment')+"; filename*=UTF-8''"+encodeURIComponent(f.name).replace(/'/g,'%27');
     res.writeHead(200,{'Content-Type':inline?f.mime:'application/octet-stream','Content-Disposition':disposition,'Content-Length':f.bytes,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"});
     res.end(data);return;
    }
    if(route==='extraction'){
     const f=fileFor(a,url.searchParams.get('id'));
     const data=JSON.parse(f.extraction??'null') as Extraction|null;
     return send(200,{...f,blob:undefined,extraction:undefined,data:a.role==='principal'&&data?{...data,blocks:data.blocks.map(b=>({...b,rowCount:b.rows.length,rows:b.rows.slice(0,25)}))}:null});
    }
    if(route==='reference')return send(200,all('SELECT * FROM hub_reference ORDER BY year DESC LIMIT 150'));
    admin(a);
    if(route==='records'){
     const kind=url.searchParams.get('kind') as Kind;check(kinds.includes(kind),'Unknown dataset.');
     const offset=Math.min(100000,Math.max(0,Number(url.searchParams.get('offset'))||0));
     const rows=all('SELECT * FROM hub_'+kind+' WHERE school=? AND archived=0 ORDER BY identifier LIMIT 100 OFFSET ?',a.school,offset);
     return send(200,{rows});
    }
    if(route==='export'){
     const kind=url.searchParams.get('kind') as Kind;check(kinds.includes(kind),'Unknown dataset.');
     const fields=[...new Set(['identifier',...schemas[kind].fields])];
     const escape=(v:unknown)=>{let value=String(v??'');if(/^[=+\-@\t\r]/.test(value))value="'"+value;return '"'+value.replaceAll('"','""')+'"';};
     const rows=all('SELECT * FROM hub_'+kind+' WHERE school=? AND archived=0 ORDER BY identifier LIMIT 10000',a.school);
     res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="'+kind+'.csv"','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
     res.end([fields.map(escape).join(','),...rows.map(r=>fields.map(f=>escape(r[f])).join(','))].join('\r\n'));return;
    }
    if(route==='knowledge'){
     const q=text(url.searchParams.get('q'),150).toLowerCase();
     const matches=all("SELECT id,name,extraction,staff_attachment FROM hub_files WHERE school=? AND archived=0 AND extraction IS NOT NULL AND instr(lower(extraction),?)>0 ORDER BY created DESC LIMIT 40",a.school,q);
     return send(200,matches.filter(f=>read(a!,f)).map(f=>({id:f.id,name:f.name,text:(JSON.parse(f.extraction).text??'').slice(0,3000)})).filter(f=>f.text));
    }
    throw new HubError('Data Hub route unavailable.',404);
   }
   check(req.method==='POST','Data Hub route unavailable.',404);
   check((!req.headers.origin||req.headers.origin===origin)&&String(req.headers['content-type']||'').startsWith('application/json'),'Request must originate from the school workspace.',403);
   const time=Date.now(), last=rate.get(a.id);
   if(last&&last.until>time){last.count++;check(last.count<=100,'Too many requests. Try again shortly.',429);}
   else rate.set(a.id,{count:1,until:time+60000});
   const data=await requestBody(req,route==='upload'?Math.ceil(limit/3)*4+18000:75000);
   a=access.identity(req);check(a,'Staff session ended.',401);
   const actor=a;
   if(route==='upload'){
    const name=text(data.name,160).replace(/[\x00-\x1f/\\]/g,'_');
    const encoded=String(data.data??'');check(/^[a-zA-Z0-9+/]*={0,2}$/.test(encoded),'Invalid upload encoding.');
    return send(201,tx(()=>saved(actor,name,Buffer.from(encoded,'base64'),{description:data.description,folder:data.folder,previous:data.previous})));
   }
   if(route==='manual'){
    const kind=data.kind as Kind;check(kinds.includes(kind),'Choose a dataset.');
    const columns=schemas[kind].fields;
    const line=(values:unknown[])=>values.map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(',');
    return send(201,tx(()=>{
     const file=saved(actor,kind+'-manual.csv',Buffer.from(line([...columns])+'\n'+line(columns.map(f=>text(data.values?.[f],4000)))));
     if(!file.duplicate){
      const block:Block={label:'Manual form',headers:[...columns],rows:[{line:2,cells:columns.map(f=>text(data.values?.[f],4000))}],kind,mapping:Object.fromEntries(columns.map((f,i)=>[f,i])),confidence:1};
      run("UPDATE hub_files SET state='review',extraction=? WHERE id=?",JSON.stringify({blocks:[block],text:'',notes:[]}),file.id);
     }
     return file;
    }));
   }
   admin(actor);
   if(route==='staff-attachment'){
    const item=access.attachment(actor,String(data.id));check(item,'Staff conversation attachment unavailable.',404);
    return send(201,tx(()=>saved(actor,item.name,Buffer.from(item.body),{staff:item.id})));
   }
   if(route==='profile'){
    const keys=['schoolName','board','academicYear','departments','grades','sections','subjects','hours','workingDays','calendar','timezone','policies'];
    check(typeof data.timezone==='string','Enter a school timezone.');
    try{new Intl.DateTimeFormat('en',{timeZone:data.timezone});}catch{throw new HubError('Enter a valid IANA timezone.');}
    const values=Object.fromEntries(keys.map(k=>[k,text(data[k],1500)]));
    tx(()=>{run('INSERT INTO hub_profile VALUES (?,?,?) ON CONFLICT(school) DO UPDATE SET settings=excluded.settings,updated=excluded.updated',actor.school,JSON.stringify(values),now());event(actor,'ONBOARDING_SAVED',actor.school);});
    return send(200,{ok:true});
   }
   if(route==='mapping'){
    const f=fileFor(actor,data.id), parsed=JSON.parse(f.extraction??'null') as Extraction|null;
    const block=parsed?.blocks[Number(data.block)];
    const kind=data.kind as Kind;check(!f.archived&&block&&kinds.includes(kind),'Select a staged table and dataset.');
    const mapping=Object.fromEntries(Object.entries(data.mapping??{}).filter(([field,index])=>(schemas[kind].fields as readonly string[]).includes(field)&&Number.isInteger(index)&&Number(index)>=0&&Number(index)<block.headers.length)) as Record<string,number>;
    check(schemas[kind].required.every(k=>Object.hasOwn(mapping,k)),'Map all mandatory fields.');
    check(new Set(Object.values(mapping)).size===Object.values(mapping).length,'Map each source column to at most one field.');
    block.kind=kind;block.mapping=mapping;block.confidence=1;delete block.question;
    tx(()=>{
     run("UPDATE hub_files SET extraction=?,state='review',updated=? WHERE id=?",JSON.stringify(parsed),now(),f.id);
     if(data.remember===true)run('INSERT INTO hub_mappings VALUES (?,?,?,?) ON CONFLICT(school,signature) DO UPDATE SET kind=excluded.kind,mapping=excluded.mapping',actor.school,signature(block.headers),kind,JSON.stringify(mapping));
     event(actor,'MAPPING_CONFIRMED',f.id,{kind,block:Number(data.block)});
    });
    return send(200,{ok:true});
   }
   if(route==='preview'||route==='approve'){
    const ids=Array.isArray(data.files)?[...new Set<string>(data.files.map(String))]:[];
    check(ids.length&&ids.length<=20,'Choose up to twenty files.');
    return send(200,route==='approve'?tx(()=>importBatch(actor,ids,true,data.replace===true)):importBatch(actor,ids,false,false));
   }
   if(route==='record-archive'){
    const kind=data.kind as Kind;check(kinds.includes(kind),'Unknown dataset.');
    tx(()=>{
     const previous=get('SELECT * FROM hub_'+kind+' WHERE school=? AND identifier=?',actor.school,String(data.identifier));
     check(previous,'Record unavailable.',404);
     run('UPDATE hub_'+kind+' SET archived=1,updated=? WHERE school=? AND identifier=?',now(),actor.school,previous.identifier);
     run('INSERT INTO hub_versions(school,kind,identifier,actor,source,location,original,old,next,created) VALUES (?,?,?,?,?,?,?,?,?,?)',actor.school,kind,previous.identifier,actor.id,previous.source,'Data Hub archive','[]',JSON.stringify(previous),JSON.stringify({...previous,archived:1}),now());
     event(actor,'RECORD_ARCHIVED',previous.identifier,{kind});
    });
    return send(200,{ok:true});
   }
   if(route==='file-action'){
    const f=fileFor(actor,data.id);
    if(data.action==='retry')check(f.state==='failed'&&f.attempt<3&&!f.archived,'This extraction cannot be retried.');
    check(['archive','restore','retry'].includes(data.action),'Unknown file action.');
    tx(()=>{
     if(data.action==='retry')run("UPDATE hub_files SET state='queued',error=NULL,updated=? WHERE id=?",now(),f.id);
     else run('UPDATE hub_files SET archived=?,updated=? WHERE id=?',data.action==='archive'?1:0,now(),f.id);
     event(actor,'FILE_'+String(data.action).toUpperCase(),f.id);
    });return send(200,{ok:true});
   }
   if(route==='source'){
    const target=sourceUrl(text(data.url,1000)), name=text(data.name,90), interval=Number(data.interval);
    const credential=text(data.credential,120);
    check(allowed.includes(target.hostname),'An administrator must allowlist this source hostname.');
    check(name&&Number.isInteger(interval)&&interval>=5&&interval<=10080,'Enter a source name and an interval from 5–10,080 minutes.');
    check(!credential||/^HUB_SOURCE_TOKEN_[A-Z0-9_]+$/.test(credential)&&process.env[credential],'The credential reference is not configured.');
    const source=id();
    tx(()=>{run('INSERT INTO hub_sources(id,school,owner,name,url,interval,next,credential_ref) VALUES (?,?,?,?,?,?,?,?)',source,actor.school,actor.id,name,target.href,interval,Date.now(),credential||null);event(actor,'SOURCE_CONNECTED',source);});
    return send(201,{id:source});
   }
   if(route==='source-action'){
    const source=get('SELECT id FROM hub_sources WHERE id=? AND school=?',String(data.id),actor.school);
    check(source&&['fetch','disconnect','reconnect'].includes(data.action),'Source or action unavailable.',404);
    tx(()=>{run('UPDATE hub_sources SET enabled=?,next=?,status=? WHERE id=?',data.action==='disconnect'?0:1,Date.now(),data.action==='disconnect'?'disconnected':'waiting',source.id);event(actor,'SOURCE_'+String(data.action).toUpperCase(),source.id);});
    return send(200,{ok:true});
   }
   if(route==='reference-refresh')return send(200,await publicData());
   throw new HubError('Data Hub route unavailable.',404);
  }catch(error){
   if(res.headersSent){res.end();return;}
   if(error instanceof HubError)return send(error.status,{error:error.message});
   if(error instanceof Error&&(error.message.startsWith('Use an approved')||error.message.startsWith('Put credentials')||error instanceof TypeError&&error.message.includes('Invalid URL')))return send(400,{error:error.message});
   console.error('Data Hub:',error instanceof Error?error.message:'Operation failed');
   send(500,{error:'The Data Hub could not complete this operation.'});
  }
 }
 return {handle,step,publicData};
}
