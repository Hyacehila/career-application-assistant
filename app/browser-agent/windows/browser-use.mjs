import { mkdtemp, readdir, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BrowserUse, Type } from '@browser_use/pi';

// Keys and page content stay with the application. Pi receives opaque IDs and
// fixed outcomes only, including in its mandatory per-run event journal.
const models={
  getModel:(provider,id)=>({provider,id,name:'CareerDesk',api:'openai-completions',baseUrl:'',
    reasoning:true,input:['text'],cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:128000,maxTokens:2048}),
};
async function removeJournal(workspace){
  const root=join(workspace,'.browser-use'),runs=join(root,'runs');
  for(const entry of await readdir(runs,{withFileTypes:true}).catch(()=>[])){
    if(entry.isFile() && /^[0-9a-f-]{36}\.jsonl?$/u.test(entry.name))await unlink(join(runs,entry.name));
  }
  for(const dir of [runs,root,workspace])await rmdir(dir).catch(()=>{});
}

export async function runBrowserUse({endpoint,targetId,session,signal,maxSteps=48,timeoutMs=300000}){
  signal.throwIfAborted();
  const workspace=await mkdtemp(join(tmpdir(),'careerdesk-tools-'));
  const names=Object.keys(session.tools);
  let agent,failure,turns=0;
  const checked=async fn=>{
    try{return await fn();}
    catch(error){
      failure=error;
      throw Error('TOOL_SESSION_STOPPED');
    }
  };
  const tools=names.map(name=>({
    name,label:name,description:session.tools[name],
    parameters:Type.Object({ref:Type.String(),key:Type.String()},{additionalProperties:false}),
    executionMode:'sequential',
    async execute(_,args,toolSignal){
      const code=await checked(()=>session.execute({action:name,...args},toolSignal));
      return {content:[{type:'text',text:/^[A-Z_]{2,50}$/u.test(code)?code:'UNVERIFIED'}],details:{}};
    },
  }));
  try{
    agent=await BrowserUse.create({
      browser:{kind:'chrome',cdpUrl:endpoint,targetId},workspace,model:'careerdesk/active',models,
      reasoning:'low',telemetry:false,log:false,recording:false,researchTools:false,highlightActions:false,
      tools,
      beforeToolCall:async({toolCall})=>!failure && (names.includes(toolCall.name) || toolCall.name==='finish')
        ?undefined:{block:true,reason:'NOT_ALLOWED'},
      validateResult:(result,toolSignal)=>checked(()=>session.check(result,toolSignal)),
      // The desktop model service already speaks GPT, DeepSeek and Anthropic
      // JSON. Translate exactly one decision to a Pi tool request, never code.
      streamFn:async function*(selected,context,settings){
        if(failure)throw Error('TOOL_SESSION_STOPPED');
        const enabled=names.filter(name=>context.tools.some(tool=>tool.name===name));
        const recent=context.messages.filter(m=>m.role==='toolResult').slice(-6)
          .map(m=>({action:m.toolName,result:m.isError?'REJECTED':m.content[0]?.text}));
        const decision=enabled.length?await checked(()=>session.next(enabled,recent,settings.signal)):{action:'review'};
        const name=enabled.includes(decision?.action)?decision.action:'finish';
        const args=name==='finish'?{result:decision?.action==='done'?'done':'review'}:{
          ref:/^r\d+$/u.test(decision.ref)?String(decision.ref):'',
          key:/^k\d+$/u.test(decision.key)?String(decision.key):'',
        };
        const message={
          role:'assistant',content:[{type:'toolCall',id:'c'+(++turns),name,arguments:args}],
          api:selected.api,provider:selected.provider,model:selected.id,timestamp:Date.now(),stopReason:'toolUse',
          usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,
            cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},
        };
        yield {type:'start',partial:{...message,content:[]}};
        yield {type:'done',reason:'toolUse',message};
      },
    });
    const result=await agent.run('Inspect this application and verify the editable controls before finishing.',
      {signal,compaction:false,maxSteps,timeoutMs});
    signal.throwIfAborted();
    if(failure)throw failure;
    return {status:result.status,output:result.output,turns};
  }finally{
    await agent?.close().catch(()=>{});
    await removeJournal(workspace).catch(()=>{});
  }
}
