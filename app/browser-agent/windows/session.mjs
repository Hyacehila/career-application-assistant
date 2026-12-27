import path from 'node:path';
import { createInterface } from 'node:readline';
import { openChrome,wait,focusChromePage } from './chrome.mjs';
import { bindExisting } from './existing-chrome.mjs';
import { makeEngine } from './engine.mjs';
import { runAgent } from './agent.mjs';
import { attachmentKinds, canSupplementAttachment } from './attachments.mjs';
import { practiceURL, sampleProfile, practiceScore, discardSample } from './practice/sample.mjs';

const tasks=new Map();
const emit=data=>process.stdout.write(JSON.stringify(data)+'\n');
let openingHost,requestId=0;
const browserFolder=path.join(process.env.LOCALAPPDATA,'CareerDesk','AgentChrome');
const pending=new Map();
const errorCode=(error,fallback)=>/^[A-Z][A-Z_0-9]+$/.test(error.message)?error.message:fallback;
const connectionClosed=error=>/^CDP connection (?:is )?closed\b/u.test(error.message);
function publish(task,event){
  if(task.closed)return;
  task.progress=event;
  task.status=event.status;
  task.attachmentRequests=event.attachments || [];
  emit({...event,taskId:task.id});
}

function connectHost(previous){
  const opening=Promise.resolve().then(()=>previous?.close()).then(()=>openChrome(browserFolder,{reuse:true})).catch(error=>{
    if(openingHost===opening)openingHost=null;
    throw error;
  });
  openingHost=opening;
  return opening;
}

async function launchHost(){
  const opening=openingHost;
  if(!opening)return connectHost();
  const host=await opening;
  try{await host.targets();return host;}
  catch(error){
    if(!connectionClosed(error))throw error;
    return openingHost===opening?connectHost(host):launchHost();
  }
}

function waitForLogin(task,signal){
  if(task.confirmRequested){
    task.confirmRequested=false;
    return Promise.resolve(true);
  }
  return new Promise(resolve=>{
    const finish=(confirmed=false)=>{
      clearTimeout(timer);
      signal.removeEventListener('abort',finish);
      task.confirm=null;
      resolve(confirmed===true);
    };
    const timer=setTimeout(finish,900);
    task.confirm=()=>finish(true);
    signal.addEventListener('abort',finish,{once:true});
  });
}

function start(task){
  if(task.running || task.closed)return;
  const controller=new AbortController();task.controller=controller;
  const {signal}=controller;
  let lastProgress={},shared,outcome,conflict;
  const counts=()=>{
    const {written,verified,draft,coverage,questions,steps}=lastProgress;
    return {written,verified,draft,coverage,questions,steps};
  };
  const interrupt=code=>{
    if(signal.aborted)return;
    conflict=code;
    controller.abort(Error(code));
    publish(task,{...counts(),status:'pausing'});
  };
  const report=event=>{
    if(signal.aborted)return;
    lastProgress=event;
    if(task.useExisting && event.status==='login_required')return;
    publish(task,event);
  };
  report({status:task.useExisting?'connecting':'waiting'});
  task.running=(async()=>{
    try{
      if(task.useExisting){
        shared=await bindExisting(task.url,{pinned:task.targetId,signal,stop:interrupt});
        task.targetId=shared.targetId;
        signal.throwIfAborted();
        report({status:'waiting'});
      }
      let decisions=0;
      const result=await runAgent({engine:shared?.engine ?? task.engine,url:task.url,model:task.model,profile:task.profile,emit:report,signal,
        uploadProofs:task.uploadProofs??=new Map(),
        allowFixture:Boolean(task.practice),
        waitForLogin:()=>{
          if(shared)throw Error('LOGIN_REQUIRED');
          return waitForLogin(task,signal);
        },
        decide:(_,system,input,signal=controller.signal)=>new Promise((resolve,reject)=>{
          signal.throwIfAborted();
          decisions++;
          report({...lastProgress,status:'model_wait'});
          const request=String(++requestId);
          const cancel=()=>{pending.delete(request);reject(Error('TASK_ENDED'));};
          signal.addEventListener('abort',cancel,{once:true});
          pending.set(request,result=>{signal.removeEventListener('abort',cancel);result.error?reject(Error(result.error)):resolve(result.decision);});
          emit({action:'askModel',taskId:task.id,request,system,input});
        })});
      if(task.practice){
        const state=await task.page.evaluate(url=>location.href===url && window.campusReport?.(),task.url);
        if(!state)throw Error('PAGE_CHANGED');
        const score=practiceScore(task.profile,state);
        score.decisions=decisions;
        if(!decisions || score.mismatches.length || score.attempts || score.unexpected ||
          score.filled!==score.required)result.status='needs_review';
        result.practiceScore=score;
        result.supplements=[];result.attachments=[];
      }
      outcome=result;
    }catch(error){
      const code=errorCode(error,task.useExisting && connectionClosed(error)?'CHROME_DISCONNECTED':'CONTROL_REVIEW');
      outcome={...counts(),status:task.useExisting && code==='LOGIN_REQUIRED'?'login_required':'stopped',code};
      if(error.reviewItems)outcome.reviewItems=error.reviewItems;
    }finally{
      if(task.useExisting)await shared?.release();
      else await task.engine?.clearSearch().catch(()=>{});
      task.running=null;
      if(conflict)publish(task,{...counts(),status:'stopped',code:conflict,released:true});
      else if(!signal.aborted)publish(task,task.useExisting?{...outcome,released:true}:outcome);
    }
  })();
}

async function pause(task){
  if(!task.running || task.closed || task.disconnecting || !['connecting','filling','model_wait','waiting','entering','loading_page'].includes(task.status))return;
  const {written,verified,draft,steps,coverage,questions}=task.progress;
  task.controller.abort();
  const state={written,verified,draft,steps,coverage,questions};
  publish(task,{...state,status:'pausing'});
  await task.running;
  if(!task.disconnecting && !task.closed && task.status==='pausing')publish(task,{...state,status:'paused',released:task.useExisting});
}

function prepare(task){
  if(task.preparing || task.closed)return;
  if(task.useExisting)return start(task);
  task.preparing=attach(task).finally(()=>{task.preparing=null;});
}

async function attach(task){
  try{
    await task.disconnecting;
    if(task.closed)return;
    const host=await launchHost();
    if(task.closed)return;
    if(task.page && (task.page.connection!==host.cdp || !(await host.targets()).some(target=>target.targetId===task.page.targetId)))
      await detach(task);
    if(!task.page)task.page=await host.tab(task.url,page=>{
      if([...tasks.values()].some(other=>other!==task && !other.closed && other.page?.targetId===page.targetId)){
        void page.connection.send('Target.detachFromTarget',{sessionId:page.sessionId}).catch(()=>{});
        throw Error('TAB_IN_USE');
      }
      task.page=page;
      task.wasAttached=true;
      publish(task,{status:'loading_page'});
    });
    if(task.closed)return;
    for(let tries=0;tries<40 && (await task.page.info()).url==='about:blank';tries++){
      if(task.closed)return;
      await wait(100);
    }
    task.engine??=await makeEngine(host,task.page);
    if(!task.closed)start(task);
  }catch(error){
    const ended=!task.wasAttached;
    publish(task,{status:'stopped',code:errorCode(error,task.page?'PAGE_LOAD_FAILED':'SESSION_FAILED'),ended});
    if(ended){
      tasks.delete(task.id);
      if(task.practice)await discardSample(task.profile);
    }
  }
}

async function detach(task){
  const {engine,page}=task;
  task.engine=null;task.page=null;
  await engine?.close().catch(()=>{});
  await page?.connection.send('Target.detachFromTarget',{sessionId:page.sessionId}).catch(()=>{});
}

async function stop(task){
  task.closed=true;
  task.controller?.abort();
  await task.preparing;
  await task.running;
  await task.disconnecting;
  // This tab belongs to setup only while it still shows our own page.
  // Real applications and user navigations must stay open for review.
  if(task.practice && task.page && (await task.page.info().catch(()=>null))?.url===task.url)
    await task.page.close().catch(()=>{});
  await detach(task);
  if(task.practice)await discardSample(task.profile);
}

function lostTarget(task,page,code){
  if(task.closed || task.preparing || task.disconnecting || page!==task.page)return;
  task.controller?.abort();
  task.confirmRequested=false;
  task.disconnecting=Promise.resolve(task.running).then(()=>detach(task)).finally(()=>{task.disconnecting=null;});
  publish(task,{status:'stopped',code});
}

async function focusTask(task,request){
  const reply=result=>emit({action:'focusResult',taskId:request.taskId,focusId:request.focusId,...result});
  if(!task || task.closed)return reply({ok:false,code:'TAB_CLOSED'});
  if(!task.page || task.disconnecting)return reply({ok:false,code:task.progress?.code || 'NOT_READY'});
  const page=task.page;
  try{
    const result=await focusChromePage(page);
    if(task.closed || page!==task.page)return reply({ok:false,code:'TAB_CLOSED'});
    reply(result);
  }catch(error){
    const targets=await page.connection.send('Target.getTargets').catch(()=>null);
    const code=!targets || connectionClosed(error)?'CHROME_DISCONNECTED':
      targets.targetInfos.some(target=>target.targetId===page.targetId)?'FOCUS_FAILED':'TAB_CLOSED';
    if(code!=='FOCUS_FAILED')lostTarget(task,page,code);
    reply({ok:false,code});
  }
}

let checkingTabs=false;
const tabMonitor=setInterval(async()=>{
  if(checkingTabs || !openingHost)return;
  const watched=[...tasks.values()].filter(task=>task.page && !task.preparing && !task.disconnecting && !task.closed)
    .map(task=>({task,page:task.page}));
  if(!watched.length)return;
  checkingTabs=true;
  try{
    const host=await openingHost;
    let ids;
    try{ids=new Set((await host.targets()).map(target=>target.targetId));}
    catch(error){if(!connectionClosed(error))return;}
    for(const {task,page} of watched){
      if(!ids || page.connection!==host.cdp)lostTarget(task,page,'CHROME_DISCONNECTED');
      else if(!ids.has(page.targetId))lostTarget(task,page,'TAB_CLOSED');
    }
  }catch{}finally{checkingTabs=false;}
},1000);

try{
  for await(const line of createInterface({input:process.stdin})){
    const cmd=JSON.parse(line),id=cmd.taskId || 'default';
    if(cmd.action==='modelReply'){pending.get(cmd.request)?.(cmd);pending.delete(cmd.request);continue;}
    let task=tasks.get(id);
    if(cmd.action==='focus'){void focusTask(task,cmd);continue;}
    if(cmd.action==='retry' && !task){emit({action:'retryResult',taskId:id,retryId:cmd.retryId,error:true});continue;}
    try{
      if(cmd.action==='open' && !task){
        const url=new URL(cmd.url);
        if(cmd.practice){
          if(![1,2].includes(cmd.practice.sample) || url.href!==practiceURL(cmd.practice.id))throw Error('INVALID_URL');
        }else if(url.protocol!=='https:' || url.username || url.password)throw Error('INVALID_URL');
        const profile=cmd.practice?await sampleProfile(cmd.practice.sample===2):cmd.profile;
        task={id,url:url.href,profile,practice:cmd.practice,useExisting:cmd.useExisting===true && !cmd.practice};
        tasks.set(id,task);
        void prepare(task);
      }else if(task && cmd.action==='pause')void pause(task);
      else if(task && cmd.action==='retry'){
        if(!['stopped','review','needs_review','paused'].includes(task.status))throw Error('TASK_ACTIVE');
        if(task.practice)cmd.profile=task.profile;
        const attachmentChanges=Object.keys(attachmentKinds).filter(key=>cmd.profile[key]!==task.profile[key]);
        for(const key of attachmentChanges){
          if(!cmd.attachmentKeys?.includes(key) || !task.attachmentRequests?.some(item=>item.key===key) ||
            !await canSupplementAttachment(key,cmd.profile[key],task.profile[key]))throw Error('PROFILE_CHANGED');
        }
        if(Object.entries(task.profile).some(([k,v])=>cmd.profile[k]!==v && !attachmentChanges.includes(k)))throw Error('PROFILE_CHANGED');
        task.profile=cmd.profile;
        emit({action:'retryResult',taskId:id,retryId:cmd.retryId});
        if(task.running && !task.disconnecting)void task.running.then(()=>prepare(task));
        else prepare(task);
      }else if(task && cmd.action==='confirmLogin'){
        if(task.status==='login_required'){
          if(task.useExisting){prepare(task);continue;}
          publish(task,{status:'checking_login'});
          if(task.confirm)task.confirm();
          else task.confirmRequested=true;
        }else if(task.page && !task.running){
          publish(task,{status:'checking_login'});
          prepare(task);
        }
      }else if(task && cmd.action==='close'){
        await stop(task);
        tasks.delete(id);emit({taskId:id,status:'ended'});
      }
    }catch(error){
      if(cmd.action==='retry')emit({action:'retryResult',taskId:id,retryId:cmd.retryId,error:true});
      else emit({taskId:id,status:'stopped',ended:!task,code:errorCode(error,'SESSION_FAILED')});
    }
  }
}finally{
  clearInterval(tabMonitor);
  await Promise.all([...tasks.values()].map(stop));
  const host=await openingHost?.catch(()=>null);
  await host?.close();
}
