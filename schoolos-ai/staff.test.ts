
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {createStaffPlatform} from './staff.ts';

const setupKey='test-only-bootstrap';
const password='school-staff-integration-test';
async function launch(path:string){
 const db=new DatabaseSync(path), platform=createStaffPlatform(db,{setupKey});
 const server=createServer((req,res)=>{void platform.handle(req,res,new URL(req.url??'/','http://127.0.0.1')).then(handled=>{
  if(!handled){res.statusCode=404;res.end();}
 });});
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 const address=server.address();
 assert.ok(address&&typeof address!=='string');
 const url='http://127.0.0.1:'+address.port+'/staff/api/';
 return {db,url,close:async()=>{
  platform.close(); server.closeAllConnections();
  await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
  db.close();
 }};
}
function client(server:()=>Awaited<ReturnType<typeof launch>>,legacyCookie=''){
 let cookie=legacyCookie;
 return async(path:string,data?:unknown,expected=200)=>{
  const url=server().url+path;
  const response=await fetch(url,{headers:{cookie,...(data?{'content-type':'application/json',origin:new URL(url).origin}:{})},...(data?{method:'POST',body:JSON.stringify(data)}:{})});
  const received=response.headers.get('set-cookie');
  if(received)cookie=received.split(';')[0];
  assert.equal(response.status,expected,response.ok?'':await response.clone().text());
  if(response.headers.get('content-type')?.includes('json'))return response.json();
  return response;
 };
}
test('three independent staff accounts exchange messages, files and announcements across restart',{timeout:15000},async()=>{
 const directory=await mkdtemp(join(tmpdir(),'school-staff-'));
 const path=join(directory,'workspace.db');
 let app=await launch(path);
 let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
 try{
  const admin=client(()=>app), a=client(()=>app), b=client(()=>app), outsider=client(()=>app,'schoolpulse=demo-parent-cookie');
  await outsider('workspace',undefined,401);
  await outsider('stream',undefined,401);
  await admin('setup',{key:setupKey,school:'Treetop School',departments:'Mathematics,Science',name:'Asha Principal',email:'principal@example.test',password},201);
  const setup=await admin('workspace');
  const math=setup.departments.find((d:any)=>d.name==='Mathematics').id;
  const science=setup.departments.find((d:any)=>d.name==='Science').id;
  async function invite(email:string,dep:string){
   const sent=await admin('invite',{email,department:dep});
   return new URLSearchParams(new URL(sent.link).hash.slice(1)).get('invite');
  }
  const alpha={invitation:await invite('a@example.test',math),name:'Teacher A',email:'a@example.test',password};
  const bravo={invitation:await invite('b@example.test',science),name:'Teacher B',email:'b@example.test',password};
  await a('join',alpha,201);await b('join',bravo,201);
  await outsider('join',bravo,403);
  const accessA=await a('workspace'), accessB=await b('workspace');
  assert.ok(accessA.directory.some((m:any)=>m.id===accessB.actor.id));
  const direct=(await a('direct',{member:accessB.actor.id})).id;
  assert.equal((await b('direct',{member:accessA.actor.id})).id,direct);
  await admin('conversation?conversation='+direct,undefined,404);
  const stream=await b('stream') as Response;
  reader=stream.body!.getReader();
  await reader.read();
  const post={content:'Planning meeting at 9.',nonce:crypto.randomUUID()};
  const first=await a('message?conversation='+direct,post);
  assert.equal((await a('message?conversation='+direct,post)).id,first.id);
  let notified=false;
  for(let index=0;index<3&&!notified;index++){
   const chunk=await reader.read();notified=Buffer.from(chunk.value??[]).toString().includes(first.id);
  }
  assert.ok(notified);
  const delivered=(await b('conversation?conversation='+direct)).messages[0];
  assert.equal(delivered.content,post.content);
  assert.equal((await a('conversation?conversation='+direct)).messages[0].receipts.delivered,1);
  await b('read?conversation='+direct,{seq:delivered.seq});
  assert.equal((await a('conversation?conversation='+direct)).messages[0].receipts.read,1);
  const response=await b('message?conversation='+direct,{content:'Confirmed.',reply:first.id,nonce:crypto.randomUUID()});
  await b('message-action?conversation='+direct,{id:response.id,operation:'edit',content:'Confirmed for tomorrow.'});
  await a('message-action?conversation='+direct,{id:response.id,operation:'react',emoji:'👍'});
  await a('message-action?conversation='+direct,{id:response.id,operation:'bookmark'});
  assert.equal((await a('conversation?conversation='+direct+'&bookmarks=1')).messages[0].reply,first.id);
  const original=await a('conversation?conversation='+direct+'&q=tomorrow');
  assert.equal(original.messages[0].reactions[0].count,1);
  for(const staff of [a,b]){
   const dm=(await staff('direct',{member:setup.actor.id})).id;
   await staff('message?conversation='+dm,{content:'Principal update.',nonce:crypto.randomUUID()});
   assert.equal((await admin('conversation?conversation='+dm)).messages.length,1);
  }
  const group=(await admin('group',{name:'Planning Committee',members:[accessA.actor.id,accessB.actor.id]})).id;
  const pdf=Buffer.from('%PDF-1.4\n% Synthetic integration fixture');
  const attachment=await a('upload?conversation='+group,{name:'planning.pdf',data:pdf.toString('base64')});
  await b('file?id='+attachment.id,undefined,404);
  const shared=await a('message?conversation='+group,{content:'Review @{'+accessB.actor.id+'}',attachments:[attachment.id],nonce:crypto.randomUUID()});
  assert.ok((await b('notifications')).inbox.some((n:any)=>n.message===shared.id&&n.kind==='mention'));
  assert.deepEqual(Buffer.from(await (await b('file?id='+attachment.id)).arrayBuffer()),pdf);
  await outsider('file?id='+attachment.id,undefined,401);
  const channel=setup.conversations.find((c:any)=>c.name==='Mathematics announcements').id;
  await a('message?conversation='+channel,{content:'Unauthorized post.',nonce:crypto.randomUUID()},403);
  await admin('message?conversation='+channel,{content:'Official departmental update.',nonce:crypto.randomUUID()});
  assert.equal((await a('conversation?conversation='+channel)).messages[0].kind,'announcement');
  await b('conversation?conversation='+channel,undefined,404);
  await admin('group-member?conversation='+group,{member:accessB.actor.id,operation:'remove'});
  await b('conversation?conversation='+group,undefined,404);
  await b('file?id='+attachment.id,undefined,404);
  const code=await admin('join-code',{});
  const requested={name:'Teacher C',email:'c@example.test',password,code:code.code};
  assert.equal((await outsider('join',requested,201)).active,false);
  await outsider('login',requested,403);
  const newcomer=(await admin('workspace')).directory.find((m:any)=>m.name==='Teacher C');
  await admin('member',{member:newcomer.id,status:'active'});
  await outsider('login',requested);
  await admin('member',{member:newcomer.id,status:'inactive'});
  await outsider('workspace',undefined,401);
  await reader.cancel();reader=undefined;
  await a('message?conversation='+direct,{content:'Message while disconnected.',nonce:crypto.randomUUID()});
  await app.close();app=await launch(path);
  const restarted=(await b('conversation?conversation='+direct)).messages;
  assert.equal(restarted.at(-1).content,'Message while disconnected.');
  assert.equal(restarted.length,3);
  assert.deepEqual(Buffer.from(await (await a('file?id='+attachment.id)).arrayBuffer()),pdf);
  const otherSchool=crypto.randomUUID();
  app.db.prepare('INSERT INTO staff_schools(id,name,created) VALUES (?,?,?)').run(otherSchool,'Other School',new Date().toISOString());
  const otherMembership=crypto.randomUUID(), teacherId=app.db.prepare('SELECT user FROM staff_members WHERE id=?').get(accessB.actor.id)!.user;
  app.db.prepare("INSERT INTO staff_members(id,school,user,name,role,status) VALUES (?,?,?,?,'teacher','active')").run(otherMembership,otherSchool,teacherId,'Teacher B');
  const cross=client(()=>app);await cross('login',{email:bravo.email,password,school:otherMembership});
  await cross('conversation?conversation='+direct,undefined,404);
  await cross('direct',{member:accessA.actor.id},404);
  const persisted=app.db.prepare('SELECT DISTINCT kind FROM staff_events').all().map(row=>row.kind);
  for(const kind of ['MESSAGE_CREATED','MESSAGE_EDITED','ATTACHMENT_UPLOADED','GROUP_CREATED','GROUP_MEMBERSHIP_CHANGED','ANNOUNCEMENT_PUBLISHED'])assert.ok(persisted.includes(kind));
 }finally{
  await reader?.cancel();await app.close();await rm(directory,{recursive:true,force:true});
 }
});
