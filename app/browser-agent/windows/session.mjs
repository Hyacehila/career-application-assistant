import path from 'node:path';
import { createInterface } from 'node:readline';
import { openChrome,wait } from './chrome.mjs';
import { makeEngine } from './engine.mjs';
import { runAgent } from './agent.mjs';

const tasks=new Map();
const emit=data=>process.stdout.write(JSON.stringify(data)+'\n');
let host,requestId=0;
const pending=new Map();
function start(task){
  if(task.running)return;
  const controller=new AbortController();task.controller=controller;task.running=true;
  const report=e=>{if(!controller.signal.aborted)emit({...e,taskId:task.id});};
  void (async()=>{
    try{
      const result=await runAgent({engine:task.engine,url:task.url,model:task.model,profile:task.profile,emit:report,signal:controller.signal,
        decide:(_,system,input)=>new Promise((resolve,reject)=>{
          const request=String(++requestId);
          const cancel=()=>{pending.delete(request);reject(Error('TASK_ENDED'));};
          controller.signal.addEventListener('abort',cancel,{once:true});
          pending.set(request,result=>{controller.signal.removeEventListener('abort',cancel);result.error?reject(Error(result.error)):resolve(result.decision);});
          emit({action:'askModel',taskId:task.id,request,system,input});
        })});
      report(result);
    }catch(error){
      const code=/^[A-Z][A-Z_0-9]+$/.test(error.message)?error.message:'CONTROL_REVIEW';
      report({status:'stopped',code});
    }finally{task.running=false;}
  })();
}
try{
  for await(const line of createInterface({input:process.stdin})){
    const cmd=JSON.parse(line),id=cmd.taskId || 'default';
    if(cmd.action==='modelReply'){pending.get(cmd.request)?.(cmd);pending.delete(cmd.request);continue;}
    let task=tasks.get(id);
    try{
      if(cmd.action==='open' && !task){
        const url=new URL(cmd.url);
        if(url.protocol!=='https:' || url.username || url.password)throw Error('INVALID_URL');
        host??=await openChrome(path.join(process.env.LOCALAPPDATA,'CareerDesk','AgentChrome'));
        const page=await host.tab(url.href);
        for(let i=0;i<100 && (await page.info()).url==='about:blank';i++)await wait(100);
        try{
          const engine=await makeEngine(cmd.engine,host,page);
          task={id,url:url.href,profile:cmd.profile,model:cmd.model,page,engine};tasks.set(id,task);start(task);
        }catch(err){await page.close().catch(()=>{});throw err;}
      }else if(task && cmd.action==='retry'){
        if(Object.entries(task.profile).some(([k,v])=>cmd.profile[k]!==v))throw Error('PROFILE_CHANGED');
        task.profile=cmd.profile;start(task);
      }else if(task && cmd.action==='focus')await task.page.cdp('Page.bringToFront');
      else if(task && cmd.action==='close'){
        task.controller.abort();await task.engine.close();await task.page.close().catch(()=>{});
        tasks.delete(id);emit({taskId:id,status:'ended'});
      }
    }catch(error){emit({taskId:id,status:'stopped',ended:!task,code:/^[A-Z_0-9]+$/.test(error.message)?error.message:'SESSION_FAILED'});}
  }
}finally{for(const task of tasks.values()){task.controller.abort();await task.engine.close().catch(()=>{});}if(host)await host.close();}
