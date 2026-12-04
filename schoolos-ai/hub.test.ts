
import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer} from 'node:http';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import * as xlsx from 'xlsx';
import {createCanvas} from '@napi-rs/canvas';
import {createStaffPlatform} from './staff.ts';
import {createHub} from './hub.ts';
import {parseSource} from './hub-parser.ts';
import {sourceUrl} from './hub-source.ts';

const profile={email:'principal@integration.test',name:'Integration principal',school:'Integration school',password:'test-only-principal-password',key:'fixture-bootstrap'};
function workbook(){
 const book=xlsx.utils.book_new();
 const sheets={Roster:[['Admission Number','Student Name','Grade','Section'],['00007','Synthetic student','8','A']],Staff:[['Staff ID','Teacher Name'],['ABC','Synthetic teacher']],Attendance:[['Admission Number','Date','Attendance Status'],['00007','2026-11-30','P']],Assessments:[['Admission Number','Subject','Examination','Marks','Maximum Marks'],['00007','Math','Term 1',18,20]]};
 for(const [name,rows] of Object.entries(sheets))xlsx.utils.book_append_sheet(book,xlsx.utils.aoa_to_sheet(rows),name);
 return xlsx.write(book,{type:'buffer',bookType:'xlsx'}) as Buffer;
}
test('Data Hub preserves cross-file relationships, reviews conflicts, polls sources and persists data',{timeout:30000},async()=>{
 const directory=await mkdtemp(join(tmpdir(),'school-hub-'));
 const path=join(directory,'workspace.sqlite');
 let remote='Admission Number,Date,Attendance Status\n00007,2026-12-01,Present';
 let calls=0;
 async function launch(){
  const db=new DatabaseSync(path);
  const staff=createStaffPlatform(db,{setupKey:profile.key});
  const hub=createHub(db,staff,{hosts:['school.example.test'],request:async(_url,options)=>{
   calls++;
   if(options.etag==='"same"')return {status:304,bytes:Buffer.alloc(0),type:'text/csv'};
   return {status:200,bytes:Buffer.from(remote),type:'text/csv',etag:'"same"'};
  }});
  const server=createServer(async(req,res)=>{
   const url=new URL(req.url??'/','http://localhost');
   if(url.pathname.includes('/hub/'))await hub.handle(req,res,url);
   else if(!await staff.handle(req,res,url)){res.statusCode=404;res.end();}
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address();assert.ok(address&&typeof address!=='string');
  return {db,hub,url:'http://127.0.0.1:'+address.port+'/staff/api/',close:async()=>{
   staff.close();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));db.close();
  }};
 }
 let app=await launch(), cookie='';
 async function invoke(uri:string,body?:unknown,status=200){
  const response=await fetch(app.url+uri,{headers:{cookie,...(body?{'content-type':'application/json'}:{})},...(body?{method:'POST',body:JSON.stringify(body)}:{})});
  cookie=response.headers.get('set-cookie')?.split(';')[0]??cookie;
  assert.equal(response.status,status,response.ok?'':await response.clone().text());
  return response.headers.get('content-type')?.includes('json')?response.json():response;
 }
 const save=(name:string,data:Buffer|string)=>invoke('hub/upload',{name,data:Buffer.from(data).toString('base64'),previous:''},201);
 try{
  await invoke('hub/workspace',undefined,401);
  await invoke('setup',profile,201);
  assert.equal((await invoke('hub/workspace')).counts.students.count,0);
  const first=await save('mixed.xlsx',workbook());
  const extra=await save('second-register.csv','Admission Number,Date,Attendance Status\n00007,2026-11-29,Late');
  const ambiguous=await save('unknown.csv','ID,Name\n002,Sample');
  const document=await save('policy.txt','Institutional policy: Source review is required.');
  for(let n=0;n<4;n++)assert.equal(await app.hub.step(),true);
  const extraction=await invoke('hub/extraction?id='+first.id);
  assert.deepEqual(extraction.data.blocks.map((b:any)=>b.kind),['students','teachers','attendance','marks']);
  assert.ok((await invoke('hub/extraction?id='+ambiguous.id)).data.blocks[0].question);
  assert.match((await invoke('hub/knowledge?q=review'))[0].text,/Source review is required/);
  const preview=await invoke('hub/preview',{files:[extra.id,first.id]});
  assert.equal(preview.ready,5);
  assert.equal((await invoke('hub/approve',{files:[extra.id,first.id]})).created,5);
  assert.equal((await invoke('hub/records?kind=students')).rows[0].identifier,'00007');
  const changed=await save('revision.csv','Admission Number,Student Name,Grade,Section\n00007,Updated synthetic student,8,A');
  await app.hub.step();
  assert.equal((await invoke('hub/preview',{files:[changed.id]})).conflicts,1);
  assert.equal((await invoke('hub/approve',{files:[changed.id],replace:true})).created,1);
  assert.equal((await invoke('hub/records?kind=students')).rows.length,1);
  const source=await invoke('hub/source',{name:'Approved export',url:'https://school.example.test/attendance.csv',interval:5},201);
  await app.hub.step();await app.hub.step();assert.equal(calls,1);
  assert.equal((await invoke('hub/workspace')).sources[0].status,'retrieved');
  app.db.prepare('UPDATE hub_sources SET next=? WHERE id=?').run(Date.now()-1,source.id);
  await app.hub.step();assert.equal(calls,2);
  assert.equal((await invoke('hub/workspace')).sources[0].status,'unchanged');
  remote=remote.replace('Present','Absent');
  app.db.prepare('UPDATE hub_sources SET next=0,etag=NULL WHERE id=?').run(source.id);
  await app.hub.step();await app.hub.step();
  assert.equal((await invoke('hub/workspace')).files.filter((f:any)=>f.source===source.id).length,2);
  await app.close();app=await launch();
  const original=await invoke('hub/file?id='+document.id);
  assert.match(await original.text(),/Institutional policy/);
  assert.equal((await invoke('hub/records?kind=students')).rows[0].name,'Updated synthetic student');
 }finally{await app.close();await rm(directory,{recursive:true,force:true});}
});
test('local OCR reads a printed image and source URL validation rejects unsafe origins',{timeout:20000},async()=>{
 const canvas=createCanvas(850,145), ctx=canvas.getContext('2d');
 ctx.fillStyle='white';ctx.fillRect(0,0,850,145);ctx.fillStyle='black';ctx.font='42px Arial';ctx.fillText('Printed register reference 0042',25,84);
 const result=await parseSource({name:'fixture.png',bytes:canvas.toBuffer('image/png')});
 assert.match(result.text,/Printed register reference 0042/);
 assert.ok((result.pages?.[0].confidence??0)>80);
 for(const url of ['http://example.test/data','https://127.0.0.1/data','https://example.test:8888/data','https://example.test/data?api_key=hidden'])assert.throws(()=>sourceUrl(url));
});
