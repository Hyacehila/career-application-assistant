export const presets={
  gpt:{format:'openai',endpoint:'https://api.openai.com/v1/chat/completions',model:'gpt-4.1-mini'},
  deepseek:{format:'openai',endpoint:'https://api.deepseek.com/chat/completions',model:'deepseek-chat'},
  custom:{format:'openai',endpoint:'',model:''}
};

export function checkConfig(config){
  const address=new URL(config.endpoint);
  if(address.username || address.password || address.search || address.hash ||
     !(address.protocol==='https:' || (address.protocol==='http:' && ['localhost','127.0.0.1','[::1]'].includes(address.hostname))))
    throw Error('请使用 HTTPS 端点，或本机 HTTP 端点。');
  if(!['openai','anthropic'].includes(config.format) || !config.model?.trim())throw Error('请填写模型名称并选择请求格式。');
}

export async function complete(config,system,input,signal,fetcher=fetch){
  checkConfig(config);
  const anthropic=config.format==='anthropic';
  const headers={'content-type':'application/json'};
  if(anthropic){headers['anthropic-version']='2023-06-01';if(config.key)headers['x-api-key']=config.key;}
  else if(config.key)headers.authorization='Bearer '+config.key;
  const messages=[{role:'user',content:JSON.stringify(input)}];
  const body=anthropic?{model:config.model,max_tokens:512,system,messages}:
    {model:config.model,messages:[{role:'system',content:system},...messages]};
  const deadline=AbortSignal.timeout(60000);
  let response;
  try{response=await fetcher(config.endpoint,{method:'POST',redirect:'error',headers,body:JSON.stringify(body),
    signal:signal?AbortSignal.any([signal,deadline]):deadline});}
  catch{throw Error('MODEL_CONNECTION');}
  if(!response.ok)throw Error('MODEL_HTTP_'+response.status);
  const data=await response.json();
  const content=anthropic?data.content?.filter(i=>i.type==='text').map(i=>i.text).join(''):data.choices?.[0]?.message?.content;
  if(typeof content!=='string')throw Error('MODEL_FORMAT');
  try{return JSON.parse(content.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/giu,''));}catch{throw Error('MODEL_FORMAT');}
}
