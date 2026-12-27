import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { UserError } from './user-error.mjs';
import { archiveStore, newEntry } from './archive.mjs';
import { normalizeProfile } from './profile.mjs';
import { recognizeResume,importChanges } from './resume-import.mjs';
import { presets, checkConfig, complete } from './model.mjs';
import { attachmentKinds, canSupplementAttachment } from './attachments.mjs';
import { practiceURL } from './practice/sample.mjs';

// The native host owns the private pipe. UI messages are nested requests,
// never native method names, return values, file paths or window identities.
let initial, worker, sequence=0, retrySequence=0, nativeSequence=0;
let closing=false,useExistingChrome=false;
let browserModeReady,browserModeWarning,importController;
const pending=new Map();
const send=message=>{if(!closing)process.stdout.write(JSON.stringify(message)+'\n');};
const ui=(view,message)=>send({kind:'ui',view,message:JSON.stringify(message)});
function native(method,data,signal){
  return new Promise((resolve,reject)=>{
    if(closing)throw new UserError('会话已结束。');
    signal?.throwIfAborted();
    const id=++nativeSequence;
    const cancel=()=>{
      pending.delete(id);
      send({kind:'cancel',id});
      reject(new UserError('MODEL_CONNECTION'));
    };
    signal?.addEventListener('abort',cancel,{once:true});
    pending.set(id,reply=>{
      signal?.removeEventListener('abort',cancel);
      if(reply.error)reject(new UserError(reply.error));
      else resolve(reply.result);
    });
    send({kind:'native',id,method,data});
  });
}
const profileRequest=command=>native('profile',command);
const archive=archiveStore(profileRequest);

async function modelFetch(url,{headers,body,signal,redirect}){
  if(redirect!=='error')throw new UserError('MODEL_CONNECTION');
  const response=await native('model',{url:new URL(url).href,headers,body},signal);
  return {
    status:response.status,ok:response.status>=200 && response.status<300,
    headers:new Headers(response.retryAfter?{'retry-after':response.retryAfter}:{}),
    json:async()=>JSON.parse(response.body)
  };
}

const tasks=new Map(), taskModels=new Map(), modelRequests=new Map();
const selectedAttachments=new Map();
const retryReplies=new Map();
const releasing=new Map(),removing=new Set();
const focusReplies=new Map();
const openingUrls=new Set();
let focusSequence=0;
const waitingLogin=new Set();
// File launches can be monitored by a local developer from stdout. Never
// include URLs, tab IDs, labels, model input, profile values or attachment paths.
function reportChromeProgress(event){
  const code=value=>/^[A-Z][A-Z0-9_]{1,55}$/.test(value||'')?value:undefined;
  const count=value=>Number.isSafeInteger(value)?value:undefined;
  send({kind:'progress',status:/^[a-z_]{2,28}$/.test(event.status)?event.status:'unknown',
    code:code(event.code),reasons:event.reasons?.map(code).filter(Boolean),
    released:event.released===true,steps:count(event.steps),verified:count(event.verified),
    written:count(event.written),required:count(event.coverage?.required),filled:count(event.coverage?.filled)});
}
function showLogin(){
  send({kind:'reminder',state:waitingLogin.size?'show':'close'});
}

async function loginReminder({action,id}){
  if(action==='list')return [...waitingLogin].map(id=>({id,host:new URL(tasks.get(id).url).hostname}));
  if(!waitingLogin.has(id))return;
  if(action==='focus'){
    send({kind:'reminder',state:'hide'});
    try{await focusTab(id);}
    catch(error){showLogin();throw error;}
  }else if(action!=='dismiss')return;
  waitingLogin.delete(id);showLogin();
}

function focusAttempt(taskId){
  return new Promise(resolve=>{
    const focusId=String(++focusSequence);
    const finish=result=>{clearTimeout(timer);focusReplies.delete(focusId);resolve(result);};
    const timer=setTimeout(()=>finish({ok:false,code:'TIMEOUT'}),6500);
    focusReplies.set(focusId,{taskId,finish});
    try{command({action:'focus',taskId,focusId});}
    catch{finish({ok:false,code:'CHROME_DISCONNECTED'});}
  });
}

async function chromeForeground(pid,activate){
  if(!Number.isSafeInteger(pid) || pid<1)return 'unknown';
  return native('foreground',{pid,activate}).catch(()=>'unknown');
}

async function focusTab(taskId){
  let result=await focusAttempt(taskId);
  for(let i=0;i<2;i++){
    if(!result.ok && result.code!=='WINDOW_IN_BACKGROUND')break;
    const status=result.ok || i===1?await chromeForeground(result.pid,false):'unknown';
    if(result.ok && status==='foreground')return true;
    if(i===1){result={ok:false,code:status==='unavailable'?'NO_FOREGROUND':'WINDOW_IN_BACKGROUND'};break;}
    await chromeForeground(result.pid,true);
    result=await focusAttempt(taskId);
  }
  const errors={TAB_CLOSED:'标签页已关闭，请点击“重新打开并继续”。',CHROME_DISCONNECTED:'Chrome 已断开，请重新打开本次申请。',
    NO_FOREGROUND:'Windows 暂时无法确认前台窗口。请返回桌面后重试，当前申请仍保留在 Chrome 中。',
    NOT_READY:'标签页正在连接，请稍后再切换。',WINDOW_IN_BACKGROUND:'Chrome 窗口未能置前。请从任务栏切换到工作台打开的 Chrome。'};
  throw new UserError(errors[result.code] || '未能确认 Chrome 窗口已切换，请重试。');
}

function askModel(task,event){
  const child=worker,config=taskModels.get(task.id);
  const controller=new AbortController();
  modelRequests.set(task.id,controller);
  const reply=data=>{
    if(modelRequests.get(task.id)===controller)modelRequests.delete(task.id);
    if(!controller.signal.aborted && child===worker && worker?.stdin.writable)
      command({action:'modelReply',request:event.request,...data});
  };
  const waitToRetry=ms=>{
    if(!controller.signal.aborted)notify({...task.progress,taskId:task.id,status:'model_wait',
      info:'模型服务限流，将在 '+Math.ceil(ms/1000)+' 秒后重试。'});
  };
  complete(config,event.system,event.input,controller.signal,modelFetch,waitToRetry)
    .then(decision=>reply({decision}),error=>reply({error:/^MODEL_[A-Z0-9_]+$/.test(error.message)?error.message:'MODEL_CONNECTION'}));
}

function notify(event){
  if(event.action==='focusResult'){
    const pending=focusReplies.get(event.focusId);
    if(pending?.taskId===event.taskId)pending.finish(event);
    return;
  }
  const task=tasks.get(event.taskId);
  if(!task)return;
  if(event.action==='retryResult'){
    const reply=retryReplies.get(task.id);
    if(reply?.id===event.retryId){
      retryReplies.delete(task.id);
      if(event.error)reply.reject(new UserError('续填资料已变化，请重新核对本次申请。'));
      else reply.resolve();
    }
    return;
  }
  if(event.action==='askModel'){
    if(!releasing.has(task.id) && taskModels.has(task.id))askModel(task,event);
    return;
  }
  if(event.status==='ended' || event.ended){
    taskModels.delete(task.id);
    selectedAttachments.delete(task.id);
    releasing.get(task.id)?.();
  }
  if(event.status==='ended' || event.ended || event.status==='pausing' || ['TAB_CLOSED','CHROME_DISCONNECTED'].includes(event.code)){
    modelRequests.get(task.id)?.abort();
    modelRequests.delete(task.id);
  }
  const previous=task.progress.status;
  // Login, pause, release and retry events carry no new page snapshot.
  // Keep the last observed listing for this task, including after a UI reload.
  if(task.progress.job || event.job)event.job={...task.progress.job,...event.job};
  if(['review','needs_review','stopped','ended','paused'].includes(event.status))task.finishedAt??=Date.now();
  else task.finishedAt=undefined;
  event.finishedAt=task.finishedAt;
  if(event.status!=='model_wait' && event.info && !event.info.includes(' · 观察 ') && event.info!==task.activity[0]?.text){
    task.activity.unshift({at:Date.now(),text:event.info});
    task.activity.length=Math.min(task.activity.length,10);
  }
  event.activity=task.activity;
  task.progress=event;
  if(initial?.useExistingChrome && task.useExisting)reportChromeProgress(event);
  ui('main',{event:'progress',data:event});
  if(!task.useExisting && event.status==='login_required' && previous!=='login_required'){waitingLogin.add(task.id);showLogin();}
  else if(event.status!=='login_required' && waitingLogin.delete(task.id))showLogin();
}

function command(data){
  if(!worker?.stdin.writable)throw new UserError('会话已结束。');
  worker.stdin.write(JSON.stringify(data)+'\n');
}

function launchWorker(){
  const child=spawn(process.execPath,['windows/session.mjs'],{windowsHide:true,stdio:['pipe','pipe','ignore']});
  worker=child;
  createInterface({input:child.stdout}).on('line',line=>{
    if(worker!==child)return;
    try{notify(JSON.parse(line));}catch{}
  });
  child.stdin.on('error',()=>{});
  const disconnected=()=>{
    if(worker!==child)return;
    worker=null;
    for(const reply of retryReplies.values())reply.reject(new UserError('填写会话已断开。'));
    retryReplies.clear();
    for(const reply of focusReplies.values())reply.finish({ok:false,code:'CHROME_DISCONNECTED'});
    for(const task of tasks.values())if(task.progress.status!=='ended' && !task.progress.ended)
      notify({taskId:task.id,status:'stopped',code:'SESSION_FAILED',ended:true});
  };
  child.on('error',disconnected);child.on('close',disconnected);
}

async function start(url,stored,slot,model,practice,useExisting=false,hiddenKeys=[]){
  // Keep unrecognized extensions in old local profiles, but do not let
  // invisible fields answer questions on a new desktop application.
  const values={...stored};
  for(const key of hiddenKeys)delete values[key];
  let address;
  try{address=new URL(url);}catch{throw new UserError('请输入 HTTPS 招聘链接。');}
  if(!practice && (address.protocol!=='https:' || address.username || address.password))throw new UserError('请输入 HTTPS 招聘链接。');
  if(!practice && !Object.keys(values).length)throw new UserError('请先添加本次使用的资料。');
  if(openingUrls.has(address.href) || [...tasks.values()].some(task=>task.url===address.href && !task.progress.ended && task.progress.status!=='ended'))throw new UserError('该招聘链接已在监看列表中。');
  openingUrls.add(address.href);
  try{if(!initial && !practice)await profileRequest({action:'save',slot,values:stored});}
  finally{openingUrls.delete(address.href);}
  if(!practice && useExisting!==useExistingChrome)throw new UserError('浏览器设置已变化，请核对后重新开始。');
  if(!worker)launchWorker();
  const id=String(++sequence);
  const task={id,url:address.href,slot,practice,useExisting,startedAt:Date.now(),values,activity:[],progress:{status:'opening',taskId:id}};
  tasks.set(id,task);taskModels.set(id,model);
  command({action:'open',taskId:id,url:address.href,profile:values,practice,useExisting});
  return task;
}

function checkSlot(slot){if(![0,1].includes(slot))throw new UserError('资料版本无效。');}
async function activeModel(){
  const config=await profileRequest({action:'loadModels',slot:0});
  if(!config[config.active])throw new UserError('请先在模型服务中保存配置。');
  return JSON.parse(config[config.active]);
}

async function profilesEmpty(){
  if(initial)return false;
  for(const slot of [0,1]){
    const data=await profileRequest({action:'load',slot});
    if(Object.values(data).some(value=>String(value??'').trim()))return false;
  }
  return true;
}

async function importResume({slot,values,model,endpoint,format,basic},file){
  checkSlot(slot);
  if(!file)throw new UserError('请从本机选择要导入的简历。');
  if(importController)throw new UserError('正在识别简历，请等待本次识别完成。');
  const controller=importController=new AbortController();
  const {signal}=controller;
  try{
    const config=await activeModel();
    checkConfig(config);
    if(config.model!==model || config.endpoint!==endpoint || config.format!==format || !!config.basic!==!!basic)
      throw new UserError('模型配置有变动，请重新打开导入窗口核对。');
    const result=await recognizeResume(file,config,{signal,fetcher:modelFetch,
      ocr:(file,pages)=>native('ocrPdf',{file,pages},signal)});
    signal.throwIfAborted();
    return {changes:importChanges(values,result.values),skipped:result.skipped,usedOCR:result.usedOCR};
  }finally{importController=undefined;}
}

async function startCheck(model){
  const sample=[...tasks.values()].filter(task=>task.practice).length%2+1;
  const practice={id:randomUUID(),sample};
  // The diagnostic can only use the packaged page. The worker supplies its
  // own demo data and ignores all user values, including any attached files.
  return start(practiceURL(practice.id),{},0,model,practice);
}

async function supplementAttachment({taskId,slot,key},file){
  const task=tasks.get(taskId),progress=task?.progress;
  if(task?.practice || task?.slot!==slot || !progress?.attachments?.some(item=>item.key===key))throw new UserError('当前任务没有此附件补充项。');
  if(!await canSupplementAttachment(key,file,task.values[key]))throw new UserError('请选择对应类型的可读文件。已指定有效附件时请保留原文件。');
  if(task.progress!==progress)throw new UserError('当前填写状态已变化，请重新选择附件。');
  const picked=selectedAttachments.get(taskId) || new Map();
  picked.set(key,file);selectedAttachments.set(taskId,picked);
  return path.basename(file);
}

async function modelAction(payload){
  const {action}=payload;
  const configs=await profileRequest({action:'loadModels',slot:0});
  const provider=action==='models'?(payload.provider || configs.active || 'gpt'):payload.provider;
  if(typeof provider!=='string' || !Object.hasOwn(presets,provider))throw new UserError('服务无效。');
  const saved=configs[provider]?JSON.parse(configs[provider]):presets[provider];
  // The native JSON bridge may reorder object keys. Keep the service menu ordered.
  if(action==='models')return {provider,endpoint:saved.endpoint,format:saved.format,basic:saved.basic===true,model:saved.model,
    hasKey:!!saved.key,configured:!!configs[provider],presets:payload.includePresets?Object.entries(presets):undefined};
  const endpoint=payload.endpoint.trim(),entered=payload.key?.trim() || '';
  const binding=payload.keyTarget;
  if(entered && (binding?.provider!==provider || typeof binding.endpoint!=='string' || binding.endpoint.trim()!==endpoint))
    throw new UserError('密钥与当前服务或端点不符，请重新输入。');
  const key=entered || (saved.endpoint.trim()===endpoint?saved.key:'') || '';
  if(!key && provider!=='custom')throw new UserError('请先填写该服务和端点的 API 密钥。');
  const config={endpoint,format:payload.format,model:payload.model.trim(),key};
  if(config.format==='openai' && payload.basic===true)config.basic=true;
  checkConfig(config);
  const autoCheck=action==='saveModel' && payload.checkSetup===true && await profilesEmpty();
  if(action==='testModel' || autoCheck){
    const reply=await complete(config,'Return only JSON {"ok":true}.',{test:true},undefined,modelFetch);
    if(reply.ok!==true)throw new UserError('模型返回格式不符。');
    if(action==='testModel')return true;
  }
  configs[provider]=JSON.stringify(config);configs.active=provider;
  await profileRequest({action:'saveModels',slot:0,values:configs});
  return autoCheck?{task:await startCheck(config)}:true;
}

function checkMode(task){
  if(task.useExisting && !useExistingChrome)throw new UserError('请先在设置中开启接管已打开的 Chrome。');
}

// Acknowledge removal only after the worker has actually detached this tab.
function releaseTask(task){
  if(task.progress.status==='ended' || task.progress.ended)return;
  return new Promise((resolve,reject)=>{
    const finish=error=>{
      clearTimeout(timer);
      releasing.delete(task.id);
      if(error)reject(error);
      else resolve();
    };
    const timer=setTimeout(()=>finish(new UserError('尚未确认会话结束，请稍后重试。')),30000);
    releasing.set(task.id,finish);
    try{
      command({action:'close',taskId:task.id});
      modelRequests.get(task.id)?.abort();
    }catch(error){finish(error);}
  });
}

async function removeTask(task,payload){
  if(!task || task.slot!==payload.slot || removing.has(task.id))throw new UserError('这份申请已处理或正在处理中。');
  const entry=payload.action==='archiveTask'?newEntry(task,payload):null;
  removing.add(task.id);
  try{
    await releaseTask(task);
    // Keep an ended task available for retry if the encrypted write fails.
    if(entry)await archive.add(entry);
    tasks.delete(task.id);
    ui('main',{event:'removed',data:{taskId:task.id}});
    return true;
  }finally{removing.delete(task.id);}
}

async function retryTask(task,values){
  if(!['stopped','review','needs_review','paused'].includes(task.progress.status))throw new UserError('请等当前步骤结束后再继续。');
  if(retryReplies.has(task.id))throw new UserError('当前任务正在恢复。');
  const priorProgress=task.progress;
  const updated=task.practice?{}:{...values},picked=selectedAttachments.get(task.id);
  const attachmentKeys=[];
  for(const key of Object.keys(attachmentKinds)){
    if(values[key]!==task.values[key])throw new UserError('请通过当前任务的文件选择控件补充附件。');
    const file=picked?.get(key);
    if(!file || !task.progress.attachments?.some(item=>item.key===key))continue;
    if(!await canSupplementAttachment(key,file,task.values[key]))throw new UserError('补充的附件已不可用，请重新选择。');
    updated[key]=file;attachmentKeys.push(key);
  }
  if(Object.entries(task.values).some(([k,v])=>updated[k]!==v && !attachmentKeys.includes(k)))throw new UserError('当前申请只能补充缺少的资料。');
  const model=await activeModel();
  checkMode(task);
  if(!taskModels.has(task.id))throw new UserError('该标签页会话已结束。');
  if(attachmentKeys.length && task.progress!==priorProgress)throw new UserError('当前填写状态已变化，请重新核对本次申请。');
  taskModels.set(task.id,model);
  if(retryReplies.has(task.id))throw new UserError('当前任务正在恢复。');
  const retryId=String(++retrySequence);
  await new Promise((resolve,reject)=>{
    retryReplies.set(task.id,{id:retryId,resolve,reject});
    try{command({action:'retry',taskId:task.id,profile:updated,attachmentKeys,retryId});}
    catch(error){retryReplies.delete(task.id);reject(error);}
  });
  task.values=updated;
  for(const key of attachmentKeys)picked.delete(key);
  return {values:updated,attachmentKeys};
}

async function restoreBrowserMode(){
  // A file launch has its own explicit mode. It must not change the desktop default.
  if(initial){useExistingChrome=initial.useExistingChrome===true;return;}
  try{
    const saved=await profileRequest({action:'loadBrowserMode',slot:0});
    useExistingChrome=saved.useExistingChrome==='true';
  }catch{
    useExistingChrome=false;
    browserModeWarning='未能读取浏览器设置，已使用独立 Chrome。';
  }
}

async function setBrowserMode(enabled){
  if(typeof enabled!=='boolean')throw new UserError('浏览器选项无效。');
  // Always stop active writers on opt-out, even when the setting cannot be saved.
  if(!enabled){
    useExistingChrome=false;
    if(worker)for(const task of tasks.values()){
      if(task.useExisting && !task.progress.ended && task.progress.status!=='ended')
        command({action:'pause',taskId:task.id});
    }
  }
  try{await profileRequest({action:'saveBrowserMode',slot:0,enabled});}
  catch{
    browserModeWarning=enabled?'浏览器设置保存失败，未开启接管。':'已停止接管，但设置保存失败。下次启动请核对浏览器模式。';
    throw new UserError(browserModeWarning);
  }
  browserModeWarning=undefined;
  useExistingChrome=enabled;
  return useExistingChrome;
}

async function desk(payload){
  await browserModeReady;
  const {action,slot=0,values:rawValues={}}=payload;
  checkSlot(slot);
  const values=['save','open','retry'].includes(action)?normalizeProfile(rawValues):rawValues;
  if(action==='listArchive')return archive.list();
  if(action==='addArchive'){
    await archive.add(newEntry(null,payload));
    return true;
  }
  if(action==='updateArchive' || action==='deleteArchive')return archive.edit(payload);
  if(action==='profilesEmpty')return profilesEmpty();
  if(action==='state')return {tasks:[...tasks.values()].map(task=>({...task,
    selectedAttachmentNames:Object.fromEntries([...(selectedAttachments.get(task.id)||[])].map(([key,file])=>[key,path.basename(file)])),
  })),fileSession:!!initial,autoOpen:!!initial && sequence===0,url:initial?.url || '',useExistingChrome,browserModeWarning};
  if(action==='setBrowserMode')return setBrowserMode(payload.enabled);
  if(action==='models' || action==='saveModel' || action==='testModel')return modelAction(payload);
  if(action==='load'){
    const data=await profileRequest(initial?{action:'import',file:initial.file,slot}:{action,slot});
    return normalizeProfile(data,{editable:true});
  }
  if(action==='cancelImport'){importController?.abort();return true;}
  if(action==='attachment')return native('pick',{kind:payload.kind==='photo'?'photo':'document'});
  if(action==='save'){if(!initial)await profileRequest({action,slot,values});return true;}
  if(action==='open'){
    const mode=useExistingChrome;
    return start(payload.url,values,slot,await activeModel(),undefined,mode,payload.hiddenKeys);
  }
  const task=tasks.get(payload.taskId);
  if(action==='deleteTask' || action==='archiveTask')return removeTask(task,payload);
  if(removing.has(payload.taskId))throw new UserError('这份申请正在结束。');
  if(!task || task.slot!==slot || task.progress.status==='ended' || task.progress.ended)throw new UserError('该标签页会话已结束。');
  if(action==='retry' || action==='confirmLogin')checkMode(task);
  if(action==='retry')return retryTask(task,values);
  if(action==='confirmLogin'){command({action,taskId:task.id});return true;}
  if(action==='focus' && !task.useExisting)return focusTab(task.id);
  if(action==='end' || action==='pause'){
    command({action:action==='end'?'close':action,taskId:task.id});
    if(action==='end')modelRequests.get(task.id)?.abort();
    return true;
  }
  throw new UserError('操作无效。');
}

async function handleUI({view,request,file}){
  const {id,method,payload}=JSON.parse(request)??{};
  if(typeof id!=='string' || id.length>64)return;
  try{
    if(!payload || typeof payload!=='object' || Array.isArray(payload))throw new UserError('操作无效。');
    let result;
    if(view==='login' && method==='reminder')result=await loginReminder(payload);
    else if(view==='main' && method==='desk')result=await desk(payload);
    else if(view==='main' && method==='supplement')result=await supplementAttachment(payload,file);
    else if(view==='main' && method==='resume')result=await importResume(payload,file);
    else throw new UserError('窗口无效。');
    ui(view,{id,result});
  }catch(error){
    if(initial?.useExistingChrome && view==='main' && method==='desk' && ['open','load','models'].includes(payload?.action))
      reportChromeProgress({status:'stopped',code:'SETUP_FAILED',released:true});
    ui(view,{id,error:error instanceof UserError?error.message:'操作失败，请检查输入。'});
  }
}

const host=createInterface({input:process.stdin});
try{
  for await(const line of host){
    const message=JSON.parse(line);
    if(message.kind==='init'){
      initial=message.initial;
      browserModeReady=restoreBrowserMode();
    }
    if(message.kind==='reply'){
      pending.get(message.id)?.(message);
      pending.delete(message.id);
    }
    if(message.kind==='ui')void handleUI(message);
  }
}finally{
  closing=true;
  importController?.abort();
  for(const controller of modelRequests.values())controller.abort();
  for(const finish of pending.values())finish({error:'会话已结束。'});
  pending.clear();
  if(worker){
    const child=worker;
    const timeout=setTimeout(()=>child.kill(),25000);
    child.once('close',()=>clearTimeout(timeout));
    child.stdin.end();
  }
}
