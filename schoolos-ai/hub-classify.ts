
import {GeminiReasoner} from './agents-model.ts';
import {kinds,schemas,type Block,type Kind} from './hub-data.ts';

const vocabulary=new Set('student staff teacher employee admission register record identifier id number no code given family full name pupil class grade standard section division subject course qualification degree date academic enrollment enrolled classroom room lab absence absent status attendance period slot examination exam evaluation test score mark marks points maximum total obtained schedule day weekday start end time amount fee currency invoice payment transport paid asset stock resource quantity inventory location category kind type assignment lesson plan title syllabus curriculum note notes description instruction department guardian parent'.split(' '));
export function configuredClassifier(){
 if(process.env.HUB_GEMINI_SCHEMA!=='true'||!process.env.GEMINI_API_KEY)return undefined;
 const model=new GeminiReasoner(process.env.GEMINI_API_KEY,process.env.GEMINI_MODEL);
 return async(block:Block)=>{
  const headers=block.headers.map((header,index)=>({index,tokens:header.toLowerCase().split(/[^a-z]+/).filter(token=>vocabulary.has(token)).slice(0,8)}));
  if(headers.filter(h=>h.tokens.length).length<2)return;
  try{
   const answer=await model.generate({instructions:'Suggest a schema for school export headers given allowed terms only. Choose unknown if unclear. All suggestions require human review. Return structured JSON.',context:{headers,schemas},
    schema:{type:'object',required:['kind','matches'],properties:{kind:{type:'string',enum:[...kinds,'unknown']},matches:{type:'array',items:{type:'object',required:['field','column'],properties:{field:{type:'string'},column:{type:'integer'}}}}}}}) as {kind:Kind;matches:{field:string;column:number}[]};
   if(!answer||!kinds.includes(answer.kind)||!Array.isArray(answer.matches))return;
   const kind=answer.kind,mapping:Record<string,number>={};
   for(const row of answer.matches)if(row&&(schemas[kind].fields as readonly string[]).includes(row.field)&&Number.isInteger(row.column)&&headers[row.column]?.tokens.length)mapping[row.field]=row.column;
   if(!schemas[kind].required.every(f=>Object.hasOwn(mapping,f))||new Set(Object.values(mapping)).size!==Object.values(mapping).length)return;
   block.question='Gemini suggested '+schemas[kind].name+'. Confirm the source columns before import.';
   block.suggestion={kind,mapping};
  }catch{/* Keep local clarification available when classification fails. */}
 };
}
