
export const schemas={
 students:{name:'Students',rank:0,required:['identifier','name','class','section'],fields:['identifier','name','class','section','guardian','enrolled']},
 teachers:{name:'Teachers',rank:0,required:['identifier','name'],fields:['identifier','name','department','subject','qualification','member']},
 attendance:{name:'Attendance',rank:1,required:['student','date','status'],fields:['student','date','period','status']},
 marks:{name:'Examination marks',rank:1,required:['student','subject','assessment','score','total'],fields:['student','subject','assessment','score','total']},
 timetable:{name:'Timetable',rank:1,required:['teacher','class','section','subject','day','start','end'],fields:['teacher','class','section','subject','day','start','end','room']},
 fees:{name:'Fees and payments',rank:1,required:['identifier','student','amount','currency','date','status'],fields:['identifier','student','amount','currency','date','status']},
 resources:{name:'Resources',rank:0,required:['identifier','name','category'],fields:['identifier','name','category','quantity','location']},
 academics:{name:'Academic planning',rank:0,required:['identifier','title','kind'],fields:['identifier','title','subject','kind','date','notes']}
} as const;
export type Kind=keyof typeof schemas;
export type Block={label:string; headers:string[]; rows:{line:number; cells:string[]}[]; kind:Kind|null; mapping:Record<string,number>; confidence:number; question?:string; suggestion?:{kind:Kind;mapping:Record<string,number>}};
export type Extraction={blocks:Block[]; text:string; notes:string[]; pages?:{label:string;text:string;confidence?:number}[]};
const clean=(s:string)=>s.toLowerCase().normalize('NFKC').replace(/[^a-z0-9]+/g,' ').trim();
const names=(input:string)=>input.split('|').map(clean);
const common:Record<string,string>={
 identifier:'identifier|id|external id|record id',name:'name|full name',class:'class|class name|grade|standard',section:'section|division',subject:'subject|subject name|course',
 student:'student id|student identifier|admission no|admission number|enrollment number|student code|student number',teacher:'teacher id|staff id|employee id|teacher code|teacher identifier',
 date:'date|attendance date|payment date|transaction date',status:'status|attendance status|present absent|attendance|payment status',period:'period|slot|period number',
 assessment:'assessment|exam|examination|test|exam name|assessment name',score:'score|marks|obtained marks|marks obtained|points',total:'total|maximum marks|max marks|out of|total marks',
 day:'day|weekday|schedule day',start:'start|start time|from time',end:'end|end time|to time',room:'room|room number|classroom|lab',amount:'amount|fee amount|payment amount',
 currency:'currency|currency code',guardian:'guardian|guardian name|parent name',enrolled:'enrolled|admission date|enrollment date|enrolment date',
 department:'department|department name',qualification:'qualification|qualifications|degree',member:'staff membership id|staff account id',
 category:'category|asset type|resource type',quantity:'quantity|stock|count',location:'location|storage location',
 title:'title|lesson title|assignment title|curriculum title',kind:'kind|type|plan type',notes:'notes|description|instructions'
};
const specific:Partial<Record<Kind,Record<string,string>>>={
 students:{identifier:'admission no|admission number|student id|student code|student number|enrollment number',name:'student name|pupil name'},
 teachers:{identifier:'teacher id|staff id|employee id|teacher code|staff number',name:'teacher name|staff name|employee name'},
 fees:{identifier:'invoice id|fee id|receipt number|payment id|transaction id'},
 resources:{identifier:'asset id|resource id|item id|inventory number',name:'asset name|item name|resource name'},
 academics:{identifier:'lesson id|assignment id|plan id|curriculum id'}
};
export const kinds=Object.keys(schemas) as Kind[];
export function suggest(headers:string[],label:string,rows:Block['rows']):Block{
 const normalized=headers.map(clean);
 const scored=kinds.map(kind=>{
  const schema=schemas[kind], mapping:Record<string,number>={};
  let unique=0;
  for(const field of schema.fields){
   const explicit=names(specific[kind]?.[field]??'').filter(Boolean), alternatives=names(common[field]??field);
   const m=normalized.findIndex(value=>value&&explicit.includes(value));
   const i=m>=0?m:normalized.findIndex(value=>value&&alternatives.includes(value));
   if(i>=0)mapping[field]=i;if(m>=0)unique++;
  }
  const required=schema.required.filter(field=>Object.hasOwn(mapping,field)).length;
  const complete=required===schema.required.length;
  const score=required*3+Object.keys(mapping).length+unique*6+(complete?15:0);
  return {kind,mapping,score,complete,unique};
 }).sort((a,b)=>b.score-a.score);
 const best=scored[0], match=best.complete&&(best.score>scored[1].score+2||best.unique>0)&&(best.kind!=='teachers'||best.unique>0||['department','qualification','member'].some(key=>Object.hasOwn(best.mapping,key)));
 return {label,headers,rows,kind:match?best.kind:null,mapping:match?best.mapping:{},confidence:match?Math.min(.99,.77+best.unique*.09):0,question:match?undefined:'Which dataset and identifiers do these columns represent?'};
}
type RowInput={line:number;cells:string[]};
export function blocksFromGrid(grid:RowInput[],name:string){
 const results:Block[]=[];let current:Block|null=null;let priorBlank=true;
 for(const row of grid){
  if(!row.cells.some(Boolean)){priorBlank=true;continue;}
  const candidate=suggest(row.cells,name+' · row '+row.line,[]);
  const recognized=candidate.kind!==null;
  if(!current||recognized&&(priorBlank||current.rows.length>0)){
   current=candidate;results.push(current);
  }else current.rows.push(row);
  priorBlank=false;
 }
 return results.filter(block=>block.rows.length);
}
export function normalize(kind:Kind,cells:string[],mapping:Record<string,number>){
 const schema=schemas[kind], values:Record<string,string|number|null>={}, errors:string[]=[];
 for(const field of schema.fields){
  const original=cells[mapping[field]];const value=String(original??'').trim();
  if(!value){if((schema.required as readonly string[]).includes(field))errors.push(field+' is required');values[field]=null;continue;}
  if(value.length>4000){errors.push(field+' exceeds the length limit');continue;}
  values[field]=value;
  if(['date','enrolled'].includes(field)){
   if(/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(value)){
    const [first,second,year]=value.split('/').map(Number);
    if(first>12&&second<=12)values[field]=year+'-'+String(second).padStart(2,'0')+'-'+String(first).padStart(2,'0');
    else if(second>12&&first<=12)values[field]=year+'-'+String(first).padStart(2,'0')+'-'+String(second).padStart(2,'0');
   }
   const iso=String(values[field]);
   if(!/^\d{4}-\d{2}-\d{2}$/.test(iso)||!Number.isFinite(Date.parse(iso))||new Date(iso).toISOString().slice(0,10)!==iso)errors.push(field+' needs an unambiguous YYYY-MM-DD date');
  }
  if(['score','total','amount','quantity'].includes(field)){
   const parsed=Number(value);if(!Number.isFinite(parsed)||parsed<0)errors.push(field+' must be a non-negative number');else values[field]=parsed;
  }
  if(['start','end'].includes(field)&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(value))errors.push(field+' needs a 24-hour HH:MM time');
 }
 if(kind==='attendance'){
  const status:Record<string,string>={p:'present',present:'present',a:'absent',absent:'absent',l:'late',late:'late',excused:'excused',leave:'excused'};
  values.status=status[String(values.status).toLowerCase()]??null;
  if(!values.status)errors.push('use Present, Absent, Late or Excused');values.period??='daily';
 }
 if(kind==='marks'&&(!(Number(values.total)>0)||Number(values.score)>Number(values.total)))errors.push('score must be within the maximum marks');
 if(kind==='timetable'){
  values.day=String(values.day).toLowerCase();
  if(!['monday','tuesday','wednesday','thursday','friday','saturday','sunday'].includes(values.day))errors.push('use a full weekday name');
  if(String(values.start)>=String(values.end))errors.push('end must follow start');
 }
 if(kind==='fees'&&!/^[A-Z]{3}$/.test(String(values.currency)))errors.push('enter a three-letter uppercase currency code');
 return {values,errors};
}
export function rowKey(kind:Kind,data:Record<string,unknown>){
 if(data.identifier)return String(data.identifier);
 const fields=kind==='attendance'?['student','date','period']:kind==='marks'?['student','subject','assessment']:['teacher','class','section','day','start','subject'];
 return JSON.stringify(fields.map(field=>data[field]));
}
