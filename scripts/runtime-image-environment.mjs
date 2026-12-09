import nextEnv from '@next/env';

export const imageEnvironmentKeys=Object.freeze(['OPENAI_API_KEY','BODY_STUDIO_IMAGE_PROVIDER','BODY_STUDIO_IMAGE_MODEL','BODY_STUDIO_PREMIUM_PROVIDER','BODY_STUDIO_PREMIUM_MODEL']);
export function imageEnvironmentPresence(env=process.env){return Object.fromEntries(imageEnvironmentKeys.map(key=>[key,typeof env[key]==='string'&&env[key].trim().length>0]));}

/** A PM2-inherited __NEXT_PROCESSED_ENV must not suppress this process's file load.
 * Preserve normal inherited-variable precedence, including the existing key.
 * Update Next's reset snapshot so app.prepare cannot discard newly parsed values. */
export function loadRuntimeEnvironment(directory,development=false){
 const logger={info(){},warn(){},error(){console.error('Runtime environment files could not be loaded. Check protected server configuration.');}};
 const loaded=nextEnv.loadEnvConfig(directory,development,logger,true);
 nextEnv.updateInitialEnv(loaded.parsedEnv??{});
 return {presence:imageEnvironmentPresence(),productionFileLoaded:loaded.loadedEnvFiles.some(file=>file.path==='.env.production.local')};
}

let observations=0;
/** Observe only redacted capability metadata, never cookies/URLs/IDs/prompts/keys.
 * Delegates write/end unchanged, including callbacks and backpressure. */
export function observeCapabilities(request,response,emit=value=>console.info(JSON.stringify(value))){
 if(observations>=3||request.method!=='GET'||!/^\/api\/body-studio\/[a-f0-9-]{36}\/capabilities(?:\?|$)/i.test(request.url??''))return;
 const chunks=[];let size=0;const write=response.write,end=response.end;
 function take(chunk,encoding){if(chunk==null||typeof chunk==='function'||size>65536)return;const bytes=typeof chunk==='string'?Buffer.from(chunk,typeof encoding==='string'?encoding:'utf8'):Buffer.from(chunk);size+=bytes.length;if(size<=65536)chunks.push(bytes);}
 response.write=function(chunk,encoding){take(chunk,encoding);return write.apply(this,arguments);};
 response.end=function(chunk,encoding){take(chunk,encoding);return end.apply(this,arguments);};
 response.once('finish',()=>{
  observations++;
  const event={event:'body_studio_capabilities_observation',pid:process.pid,status:response.statusCode,presence:imageEnvironmentPresence()};
  if(response.statusCode!==200){emit({...event,category:'capabilities_request_failed'});return;}
  try{
   if(size>65536)throw Error();const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
   const tiers=Object.fromEntries(['draft','standard','premium'].map(id=>[id,body.tiers?.some(tier=>tier.id===id&&tier.available===true)===true]));
   emit({...event,category:'authenticated_capabilities_response',providerIsOpenAI:body.provider==='openai/gpt-image-2.6-flare',generation:body.capabilities?.generation===true,editing:body.capabilities?.editing===true,premiumIsOpenAI:body.premiumProvider==='openai/gpt-image-2.6-sunburst',tiers});
  }catch{emit({...event,category:'capabilities_response_not_inspectable'});}
 });
}
