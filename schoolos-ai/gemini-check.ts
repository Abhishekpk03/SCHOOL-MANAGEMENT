import {GeminiReasoner, geminiFailure} from './agents-model.ts';

const key = process.env.GEMINI_API_KEY?.trim();
if (!key) {
  console.error('GEMINI_API_KEY is empty. Set it in schoolos-ai/.env.');
  process.exitCode = 1;
} else {
  try {
    if(process.argv.includes('--list')){
      const ids:string[]=[];
      let next='';
      for(let page=0;page<5;page++){
        const url=new URL('https://generativelanguage.googleapis.com/v1beta/models');
        url.searchParams.set('pageSize','100');
        if(next)url.searchParams.set('pageToken',next);
        const response=await fetch(url,{headers:{'x-goog-api-key':key},signal:AbortSignal.timeout(10000),redirect:'error'});
        if(!response.ok)throw new Error('Gemini model listing returned HTTP '+response.status+'.');
        const result=await response.json() as {models?:{name:string;supportedGenerationMethods:string[]}[];nextPageToken?:string};
        for(const model of result.models??[])if(model.supportedGenerationMethods?.includes('generateContent')&&/^models\/gemini-[a-z\d.-]+$/i.test(model.name))ids.push(model.name.slice(7));
        next=result.nextPageToken??'';
        if(!next)break;
      }
      console.log(JSON.stringify({generateContent:ids,moreAvailable:!!next}));
    }else{
    const model = new GeminiReasoner(key, process.env.GEMINI_MODEL);
    const result = await model.generate({
      instructions: 'Return the requested synthetic status value.',
      context: {status: 'ok'},
      schema: {type: 'object', required: ['status'], properties: {status: {type: 'string', enum: ['ok']}}}
    }) as {status?: string};
    if (result?.status !== 'ok') throw Error('Invalid smoke test result.');
    console.log(JSON.stringify(model.status()));
    }
  } catch (error) {
    console.error(error instanceof Error&&/^Gemini model listing returned HTTP \d+\.$/.test(error.message)?error.message:geminiFailure(error));
    process.exitCode = 1;
  }
}
