
import {parentPort,workerData} from 'node:worker_threads';
import {createRequire} from 'node:module';
import {dirname,join} from 'node:path';
import * as xlsx from 'xlsx';
import {blocksFromGrid,type Extraction} from './hub-data.ts';
const require=createRequire(import.meta.url);
type ParserInput={name:string;bytes:Uint8Array};
const encoder=new TextDecoder('utf-8',{fatal:true});
const asString=(value:unknown)=>typeof value==='string'?value.trim().slice(0,4000):typeof value==='number'||typeof value==='boolean'?String(value):'';
const maxRows=10000;
export async function parseSource({name,bytes}:ParserInput):Promise<Extraction>{
 const ext=name.toLowerCase().split('.').at(-1);
 const buf=Buffer.from(bytes);
 const result:Extraction={blocks:[],text:'',notes:[]};
 let remaining=maxRows;
 const grid=(name:string,rows:string[][])=>{
  if(rows.length>remaining)throw Error('The source exceeds the 10,000 row processing limit. Split the export.');
  remaining-=rows.length;
  result.blocks.push(...blocksFromGrid(rows.map((cells,i)=>({line:i+1,cells})),name));
 };
 if(['csv','xls','xlsx'].includes(ext!)){
  const wb=xlsx.read(ext==='csv'?encoder.decode(buf):buf,{type:ext==='csv'?'string':'buffer',cellDates:true,raw:true,sheetRows:maxRows+1});
  if(wb.SheetNames.length>30)throw Error('The source exceeds 30 worksheets.');
  for(const name of wb.SheetNames){
   const sheet=wb.Sheets[name];
   if(!sheet['!ref'])continue;
   const span=xlsx.utils.decode_range(sheet['!fullref']??sheet['!ref']);
   if(span.e.r-span.s.r>=maxRows||span.e.c-span.s.c>=150)throw Error('A worksheet exceeds the row or column limit.');
   let unsupported=0;
   const rows:string[][]=[];
   for(let row=0;row<=span.e.r;row++){
    const cells:string[]=[];
    for(let column=0;column<=span.e.c;column++){
     const cell=sheet[xlsx.utils.encode_cell({r:row,c:column})];
     if(cell?.f&&cell.v===undefined)unsupported++;
     const value=cell?.t==='d'&&cell.v instanceof Date?cell.v.toISOString().slice(0,10):cell?.w??cell?.v;
     cells.push(asString(value));
    }
    while(cells.at(-1)==='')cells.pop();rows.push(cells);
   }
   if(sheet['!merges']?.length)result.notes.push(name+': merged cells were retained at their original top-left position; blank values require review.');
   if(unsupported)result.notes.push(name+': '+unsupported+' formulas have no cached output; they were not executed.');
   grid(name,rows);
  }
 }else if(ext==='json'){
  const input=JSON.parse(encoder.decode(buf));
  const groups=Array.isArray(input)?[['Export',input]]:Object.entries(input??{}).filter(([,value])=>Array.isArray(value));
  for(const [label,items] of groups as [string,unknown[]][]){
   const rows=items.filter((item):item is Record<string,unknown>=>Boolean(item)&&typeof item==='object'&&!Array.isArray(item));
   if(!rows.length)continue;
   const headers=[...new Set(rows.flatMap(item=>Object.keys(item)))].slice(0,150);
   grid(label,[headers,...rows.map(item=>headers.map(h=>asString(item[h])))]);
  }
  if(!result.blocks.length)result.notes.push('No supported arrays of flat records were found.');
 }else if(ext==='html'){
  const {load}=await import('cheerio'), $=load(encoder.decode(buf));
  $('script,style,iframe').remove();
  $('table').slice(0,30).each((idx,table)=>{
   const rows=$(table).find('tr').slice(0,maxRows+1).map((_i,row)=>[$(row).children('td,th').slice(0,150).map((_j,cell)=>asString($(cell).text())).get()]).get() as unknown as string[][];
   grid('Web table '+(idx+1),rows);
  });
  result.text=$('main,article').first().text().trim()||$('body').text().trim();
  if(!result.blocks.length)result.notes.push('No structured table was found. Stored the accessible page text as knowledge.');
 }else if(ext==='docx'){
  const mammoth=await import('mammoth');
  const {load}=await import('cheerio');
  const raw=await mammoth.extractRawText({buffer:buf});
  result.text=raw.value;
  const rendered=await mammoth.convertToHtml({buffer:buf},{externalFileAccess:false});
  const $=load(rendered.value);
  $('table').slice(0,30).each((idx,table)=>{
   const rows=$(table).find('tr').map((_i,row)=>[$(row).children('td,th').slice(0,150).map((_j,cell)=>asString($(cell).text())).get()]).get() as unknown as string[][];
   grid('Word table '+(idx+1),rows);
  });
  result.notes.push(...raw.messages.slice(0,10).map(m=>m.message));
 }else if(ext==='txt'){
  result.text=encoder.decode(buf);
 }else if(ext==='pdf'||['jpg','jpeg','png','tif','tiff'].includes(ext!)){
  result.pages=[];
  let engine:Awaited<ReturnType<typeof import('tesseract.js').createWorker>>|undefined;
  const recognize=async(image:Buffer)=>{
   const ocr=await import('tesseract.js');
   engine??=await ocr.createWorker('eng',1,{langPath:join(dirname(require.resolve('@tesseract.js-data/eng/package.json')),'4.0.0_best_int'),cacheMethod:'none'});
   const {data}=await engine.recognize(image);
   return {text:data.text,confidence:data.confidence};
  };
  try{
   if(ext==='pdf'){
    const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
    const options={data:new Uint8Array(buf),disableFontFace:true,isEvalSupported:false,stopAtErrors:true};
    const job=pdfjs.getDocument(options);
    const doc=await job.promise;
    try{
     if(doc.numPages>35)throw Error('PDF processing is limited to 35 pages.');
     for(let number=1;number<=doc.numPages;number++){
      const page=await doc.getPage(number);
      const content=await page.getTextContent();
      const plain=content.items.map(item=>'str' in item?item.str+(item.hasEOL?'\n':' '):'').join('').trim();
      if(plain)result.pages.push({label:'Page '+number,text:plain});
      else{
       const {createCanvas}=await import('@napi-rs/canvas');
       const original=page.getViewport({scale:1}), view=page.getViewport({scale:Math.min(2,2100/Math.max(original.width,original.height))});
       const canvas=createCanvas(Math.ceil(view.width),Math.ceil(view.height));
       await page.render({canvasContext:canvas.getContext('2d') as any,viewport:view,canvas:canvas as any}).promise;
       result.pages.push({label:'Page '+number,...await recognize(canvas.toBuffer('image/png'))});
      }
      page.cleanup();
     }
    }finally{await job.destroy();}
   }else result.pages.push({label:'Image 1',...await recognize(buf)});
  }finally{await engine?.terminate();}
  result.pages=result.pages.map(page=>({...page,text:page.text.slice(0,18000)}));
  result.text=result.pages.map(page=>page.label+'\n'+page.text).join('\n\n');
  result.notes.push('Review the original before using extracted document text. Low-confidence or unreadable handwriting requires human transcription.');
  for(const page of result.pages){
   if(page.confidence!==undefined&&page.confidence<75){result.notes.push(page.label+': OCR confidence '+Math.round(page.confidence)+'%; verify manually.');continue;}
   const split=page.text.split(/\r?\n/).map(line=>line.trim().split(/\t+| {2,}|\s*\|\s*/).map(asString));
   if(split.filter(row=>row.length>=3).length>1)grid(page.label,split);
  }
 }else throw Error('This file format is unsupported.');
 result.text=result.text.slice(0,100000);
 if(!result.blocks.length&&!result.text)result.notes.push('No readable rows or text extracted. Review the original and add a transcription if available.');
 return result;
}
if(parentPort&&workerData){
 try{parentPort.postMessage({result:await parseSource(workerData)});}
 catch(error){parentPort.postMessage({error:error instanceof Error?error.message:'Extraction failed.'});}
}
