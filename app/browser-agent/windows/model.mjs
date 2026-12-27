import { setTimeout as delay } from 'node:timers/promises';
import { UserError } from './user-error.mjs';

export const presets={
  gpt:{label:'OpenAI · GPT',format:'openai',endpoint:'https://api.openai.com/v1/chat/completions',model:'gpt-6-luna'},
  deepseek:{label:'DeepSeek',format:'openai',endpoint:'https://api.deepseek.com/chat/completions',model:'deepseek-flash'},
  qwen:{label:'阿里云百炼 · 千问',format:'openai',endpoint:'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',model:'qwen3.8-flash'},
  kimi:{label:'月之暗面 · Kimi',format:'openai',endpoint:'https://api.moonshot.cn/v1/chat/completions',model:'kimi-k3.1-pro'},
  glm:{label:'智谱 · GLM',format:'openai',endpoint:'https://open.bigmodel.cn/api/paas/v4/chat/completions',model:'glm-5.3-flash'},
  gemini:{label:'Google · Gemini',format:'openai',endpoint:'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',model:'gemini-helium'},
  claude:{label:'Anthropic · Claude',format:'anthropic',endpoint:'https://api.anthropic.com/v1/messages',model:'claude-sonnet-5-6'},
  custom:{label:'自定义服务',format:'openai',endpoint:'',model:''}
};

export function checkConfig(config){
  let address;
  try{address=new URL(config.endpoint);}catch{throw new UserError('请填写完整的模型请求端点。');}
  if(address.username || address.password || address.search || address.hash ||
     !(address.protocol==='https:' || (address.protocol==='http:' && ['localhost','127.0.0.1','[::1]'].includes(address.hostname))))
    throw new UserError('请使用 HTTPS 端点，或本机 HTTP 端点。');
  if(!['openai','anthropic'].includes(config.format) || !config.model?.trim())throw new UserError('请填写模型名称并选择请求格式。');
}

function retryDelay(response){
  const header=response.headers.get('retry-after')?.trim();
  if(!header)return;
  const milliseconds=/^\d+$/u.test(header)?Number(header)*1000:Date.parse(header)-Date.now();
  if(Number.isFinite(milliseconds) && milliseconds>=0 && milliseconds<=15000)return Math.max(1000,milliseconds);
}

// Decision prompts can contain an entire application plus a 200-item menu.
// Keep the full observation for execution and verification on the client.
// In the request refer to the single ordered list of experience keys, and
// omit only satisfied, non-interactive controls and redundant empty metadata.
function lunaObservation(input){
  if(!Array.isArray(input?.controls) || input.task==='match')return input;
  const controls=[];
  for(const item of input.controls){
    if(!Array.isArray(item.actions))return input;
    if(item.actions.every(action=>action==='inspect') && !item.personalConflict && !item.nativeInvalid &&
      !(item.required && !item.hasValue))continue;
    if(item.hasValue && !item.multiple && !item.canReplaceDate && !item.nativeInvalid && !item.personalConflict &&
      (item.prefilledKeys?.length || item.verifiedKeys?.length))continue;
    const control={...item};
    if(control.experience && input.experiences?.some(group=>group.category===control.experience.category))
      control.experience={category:control.experience.category,position:control.experience.position};
    for(const [key,value] of Object.entries(control)){
      if(value==='' || Array.isArray(value) && !value.length || value===false && !['hasValue','required'].includes(key))
        delete control[key];
    }
    controls.push(control);
  }
  return {fields:input.fields,experiences:input.experiences,...input,controls,history:input.history?.slice(-12)};
}

export async function complete(config,system,input,signal,fetcher=fetch,onRetry=()=>{}){
  checkConfig(config);
  const anthropic=config.format==='anthropic';
  const headers={'content-type':'application/json'};
  if(anthropic){headers['anthropic-version']='2023-06-01';if(config.key)headers['x-api-key']=config.key;}
  else if(config.key)headers.authorization='Bearer '+config.key;
  const luna=!anthropic && config.endpoint===presets.gpt.endpoint && config.model==='gpt-6-luna';
  const messages=[{role:'user',content:JSON.stringify(luna?lunaObservation(input):input)}];
  const body=anthropic?{model:config.model,max_tokens:input.task==='resume'?16384:1024,output_config:{effort:'low'},system,messages}:
    {model:config.model,messages:[{role:'system',content:system},...messages]};
  if(!anthropic && !config.basic){
    body.reasoning_effort='low';
    if(luna)body.response_format={type:'json_object'};
  }
  const deadline=AbortSignal.timeout(input.task==='resume'?180000:60000);
  const requestSignal=signal?AbortSignal.any([signal,deadline]):deadline;
  const request={method:'POST',redirect:'error',headers,body:JSON.stringify(body),signal:requestSignal};
  let response;
  for(let attempt=0;attempt<2;attempt++){
    try{response=await fetcher(config.endpoint,request);}
    catch{throw new UserError('MODEL_CONNECTION');}
    if(response.status!==429)break;
    const data=await response.json().catch(()=>null);
    if(data?.error?.code==='insufficient_quota')throw new UserError('MODEL_QUOTA_EXHAUSTED');
    const retry=retryDelay(response);
    if(attempt || retry===undefined)throw new UserError('MODEL_RATE_LIMIT');
    onRetry(retry);
    await delay(retry,undefined,{signal:requestSignal});
  }
  if(!response.ok){
    if([400,422].includes(response.status)){
      const failure=await response.json().catch(()=>null);
      const detail=[failure?.error?.param,failure?.error?.message].join(' ');
      if(/reasoning_effort|output_config|\beffort\b/iu.test(detail))throw new UserError('MODEL_EFFORT_UNSUPPORTED');
    }
    throw new UserError('MODEL_HTTP_'+response.status);
  }
  // Never propagate provider text or JSON parse errors to the desktop UI.
  // Some gateways include part of the original request in their error pages.
  const data=await response.json().catch(()=>null);
  const content=anthropic?(Array.isArray(data?.content)?data.content.filter(i=>i?.type==='text').map(i=>i.text).join(''):''):
    data?.choices?.[0]?.message?.content;
  if(typeof content!=='string')throw new UserError('MODEL_FORMAT');
  let result;
  try{result=JSON.parse(content.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/giu,''));}
  catch{throw new UserError('MODEL_FORMAT');}
  if(!result || typeof result!=='object' || Array.isArray(result) ||
    input.test && result.ok!==true || input.task==='aliases' && (!result.aliases || typeof result.aliases!=='object') ||
    (Array.isArray(input.controls) || input.task==='explore') && typeof result.action!=='string')throw new UserError('MODEL_FORMAT');
  return result;
}
