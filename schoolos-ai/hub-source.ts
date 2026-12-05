
import {lookup} from 'node:dns/promises';
import {request} from 'node:https';
import {isIP} from 'node:net';
export const publicReference='https://api.worldbank.org/v2/country/IND/indicator/SE.PRM.ENRR?format=json&per_page=100';
const max=8*1024*1024;
function publicIPv4(ip:string){
 const [a,b,c]=ip.split('.').map(Number);
 return isIP(ip)===4&&a!==0&&a!==10&&a!==127&&a<224&&!(a===100&&b>=64&&b<=127)&&
 !(a===169&&b===254)&&!(a===172&&b>=16&&b<=31)&&!(a===192&&(b===168||b===0||b===88&&c===99))&&
 !(a===198&&(b===18||b===19||b===51&&c===100))&&!(a===203&&b===0&&c===113);
}
export function sourceUrl(value:string){
 const url=new URL(value);
 if(url.protocol!=='https:'||url.username||url.password||url.port||url.hash||isIP(url.hostname)||url.hostname.includes(':'))throw Error('Use an approved public HTTPS hostname, with no embedded credentials or custom port.');
 if([...url.searchParams.keys()].some(key=>/key|token|password|secret|signature|authorization|credential/i.test(key)))throw Error('Put credentials in server configuration, outside the URL.');
 return url;
}
export async function retrieve(value:string,options:{allowed:string[];etag?:string;lastModified?:string;authorization?:string}){
 const url=sourceUrl(value);
 if(!options.allowed.includes(url.hostname))throw Error('This hostname is not in the administrator’s connector allowlist.');
 const found=await lookup(url.hostname,{all:true,verbatim:true});
 const candidates=found.filter(item=>item.family===4);
 if(!candidates.length||candidates.some(item=>!publicIPv4(item.address)))throw Error('The source does not resolve exclusively to approved public IPv4 destinations.');
 const address=candidates[0].address;
 return new Promise<{status:number;bytes:Buffer;type:string;etag?:string;lastModified?:string}>( (resolve,reject)=>{
  const headers:Record<string,string>={Accept:'application/json,text/csv,text/html,application/pdf,application/octet-stream','Accept-Encoding':'identity','User-Agent':'SchoolOS-Authorized-Data-Hub/1'};
  if(options.etag)headers['If-None-Match']=options.etag;
  if(options.lastModified)headers['If-Modified-Since']=options.lastModified;
  if(options.authorization)headers.Authorization=options.authorization;
  const connectionOptions={autoSelectFamily:false};
  const req=request(url,{...connectionOptions,headers,family:4,lookup:(_host,_opts,done)=>done(null,address,4),signal:AbortSignal.timeout(15000)},res=>{
   const status=res.statusCode??0;
   if(status!==200&&status!==304){res.resume();reject(Error('Source HTTP '+status+(status>=300&&status<400?' (redirects are disabled)':'')));return;}
   if(Number(res.headers['content-length'])>max){res.destroy(Error('Remote source exceeds 8 MB.'));return;}
   let size=0;const chunks:Buffer[]=[];
   res.on('data',(chunk:Buffer)=>{size+=chunk.length;if(size>max)res.destroy(Error('Remote source exceeds 8 MB.'));else chunks.push(chunk);});
   res.on('error',reject);
   res.on('end',()=>resolve({status,bytes:Buffer.concat(chunks),type:String(res.headers['content-type']??''),etag:res.headers.etag,lastModified:res.headers['last-modified']}));
  });
  req.on('error',reject);req.end();
 });
}
