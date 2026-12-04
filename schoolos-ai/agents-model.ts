export type Schema = {type:string; properties?:Record<string,Schema>; required?:string[]; items?:Schema; enum?:string[]};
export type ModelInput = {instructions:string; context:unknown; schema:Schema};
export interface Reasoner {name:string; generate(input:ModelInput):Promise<unknown>}

export class GeminiReasoner implements Reasoner {
 readonly name:string;
 private readonly key:string;
 private readonly model:string;
 private readonly request:typeof fetch;
 constructor(key:string, model='gemini-2.5-flash', request=fetch) {
  this.key=key;this.model=model;this.request=request;
  if(!/^[a-zA-Z0-9._-]+$/.test(model))throw Error('Invalid Gemini model identifier.');
  this.name='Gemini · '+model;
 }
 async generate(input:ModelInput):Promise<unknown> {
  const url='https://generativelanguage.googleapis.com/v1beta/models/'+this.model+':generateContent';
  for(let attempt=1; attempt<=2; attempt++){
   try{
    const response=await this.request(url,{
     method:'POST',
     headers:{'x-goog-api-key':this.key,'content-type':'application/json'},
     signal:AbortSignal.timeout(6000),
     body:JSON.stringify({systemInstruction:{parts:[{text:input.instructions}]},
      contents:[{role:'user',parts:[{text:JSON.stringify(input.context)}]}],
      generationConfig:{responseMimeType:'application/json',responseSchema:input.schema,maxOutputTokens:1536,temperature:0.15}})
    });
    if(!response.ok){
     const error=Object.assign(Error('Gemini returned HTTP '+response.status+'.'),{retryable:response.status===408||response.status===429||response.status>=500});
     await response.body?.cancel();
     throw error;
    }
    const data=await response.json();
    const parts=data.candidates?.[0]?.content?.parts as {text?:string;thought?:boolean}[]|undefined;
    const text=parts?.filter(part=>!part.thought).map(part=>part.text??'').join('');
    if(!text)throw Object.assign(Error('Gemini returned no structured answer.'),{retryable:false});
    return JSON.parse(text);
   }catch(error){
    const issue=error as {retryable?:boolean;name?:string;message?:string};
    if(attempt===2||issue.retryable===false)throw Error(issue.retryable!==undefined?issue.message:'Gemini request or structured response failed.');
    await new Promise(resolve=>setTimeout(resolve,250));
   }
  }
  throw Error('Gemini retry budget exhausted.');
 }
}
