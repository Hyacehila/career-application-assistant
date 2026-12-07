const { app, BrowserWindow, dialog, ipcMain, screen, net } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { pathToFileURL } = require('node:url');

const directory=path.join(process.resourcesPath,'agent');
const indexFile=path.join(__dirname,'index.html');
const pageURL=pathToFileURL(indexFile).href;
let window, worker, sequence=0;
const tasks=new Map(), taskModels=new Map();
const modelModule=()=>import(pathToFileURL(path.join(directory,'windows','model.mjs')).href);
let initial;
const applyIndex=process.argv.indexOf('--apply');
if(applyIndex>=0 && process.argv.length===applyIndex+3)
  initial={file:path.resolve(process.argv[applyIndex+1]),url:process.argv[applyIndex+2]};

const reminderFile=path.join(__dirname,'login.html');
let reminder;
const waitingLogin=new Set();
function showLogin(){
  if(!waitingLogin.size){
    if(reminder && !reminder.isDestroyed())reminder.destroy();
    return;
  }
  if(reminder && !reminder.isDestroyed()){
    reminder.webContents.send('login-list');return;
  }
  const {x,y,width,height}=screen.getDisplayMatching(window.getBounds()).workArea;
  const popup=new BrowserWindow({width:352,height:172,x:x+width-368,y:y+height-188,show:false,
    frame:false,resizable:false,alwaysOnTop:true,skipTaskbar:true,backgroundColor:'#e5f2e7',title:'CareerDesk 登录提醒',
    webPreferences:{preload:path.join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
  reminder=popup;
  popup.on('closed',()=>{if(reminder===popup)reminder=null;});
  popup.once('ready-to-show',()=>{if(waitingLogin.size)popup.showInactive();});
  popup.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  popup.webContents.on('will-navigate',event=>event.preventDefault());
  popup.loadFile(reminderFile);
}
ipcMain.handle('login-reminder',(event,action,id)=>{
  if(!reminder || event.sender!==reminder.webContents || event.senderFrame?.url!==pathToFileURL(reminderFile).href)throw Error('窗口无效。');
  if(action==='list')return [...waitingLogin].map(id=>({id,host:new URL(tasks.get(id).url).hostname}));
  if(!waitingLogin.has(id))return;
  if(action==='focus')command({action:'focus',taskId:id});
  else if(action!=='dismiss')return;
  waitingLogin.delete(id);showLogin();
});
function notify(event){
  const task=tasks.get(event.taskId);
  if(!task)return;
  if(event.action==='askModel'){
    const child=worker,config=taskModels.get(task.id);
    const reply=data=>{if(child===worker && worker?.stdin.writable)command({action:'modelReply',request:event.request,...data});};
    modelModule().then(({complete})=>complete(config,event.system,event.input,undefined,net.fetch.bind(net)))
      .then(decision=>reply({decision}),error=>reply({error:/^MODEL_[A-Z0-9_]+$/.test(error.message)?error.message:'MODEL_CONNECTION'}));
    return;
  }
  if(event.status==='ended' || event.ended)taskModels.delete(task.id);
  const previous=task.progress.status;
  task.progress=event;
  if(window && !window.isDestroyed())window.webContents.send('progress',event);
  if(!window || window.isDestroyed())return;
  if(event.status==='login_required' && previous!=='login_required'){waitingLogin.add(task.id);showLogin();}
  else if(event.status!=='login_required' && waitingLogin.delete(task.id))showLogin();
}
function profileRequest(command){
  return new Promise((resolve,reject)=>{
    const child=spawn(path.join(directory,'CareerDesk.exe'),['--profile-request'],{windowsHide:true,stdio:['pipe','pipe','ignore']});
    let answer='';
    child.stdout.setEncoding('utf8').on('data',part=>answer+=part);
    child.on('error',reject);child.stdin.on('error',reject);
    child.on('close',()=>{
      try{const result=JSON.parse(answer);if(!result.ok)throw Error(result.error);resolve(result.values);}
      catch(error){reject(Error(answer && error.name!=='SyntaxError'?error.message:'资料服务未返回结果。'));}
    });
    child.stdin.end(JSON.stringify(command));
  });
}
function command(data){if(!worker || !worker.stdin.writable)throw Error('会话已结束。');worker.stdin.write(JSON.stringify(data)+'\n');}
function start(url,values,slot,engine,model){
  const address=new URL(url);
  if(address.protocol!=='https:' || address.username || address.password)throw Error('请输入 HTTPS 招聘链接。');
  if(!Object.keys(values).length)throw Error('请先添加本次使用的资料。');
  if([...tasks.values()].some(task=>task.url===address.href && !task.progress.ended && task.progress.status!=='ended'))throw Error('该招聘链接已在监看列表中。');
  if(!worker){
    const child=spawn(path.join(directory,'runtime','node.exe'),['windows/session.mjs'],{cwd:directory,windowsHide:true,stdio:['pipe','pipe','ignore']});
    worker=child;
    createInterface({input:child.stdout}).on('line',line=>{
      if(worker!==child)return;
      try{notify(JSON.parse(line));}catch{}
    });
    child.stdin.on('error',()=>{});
    const disconnected=()=>{
      if(worker!==child)return;
      worker=null;
      for(const task of tasks.values())if(task.progress.status!=='ended' && !task.progress.ended)
        notify({taskId:task.id,status:'stopped',code:'SESSION_FAILED',ended:true});
    };
    child.on('error',disconnected);child.on('close',disconnected);
  }
  const id=String(++sequence);
  const task={id,url:address.href,slot,engine,values,progress:{status:'opening',taskId:id}};
  tasks.set(id,task);taskModels.set(id,model);
  command({action:'open',taskId:id,url:address.href,profile:values,engine});
  return task;
}
function checkSlot(slot){if(![0,1].includes(slot))throw Error('资料版本无效。');}
ipcMain.handle('desk',async(event,payload)=>{
  if(event.sender!==window.webContents || event.senderFrame?.url!==pageURL)throw Error('窗口无效。');
  const {action,slot=0,values={}}=payload;
  checkSlot(slot);
  if(action==='state')return {tasks:[...tasks.values()],fileSession:!!initial,url:initial?.url || ''};
  if(action==='models' || action==='saveModel' || action==='testModel'){
    const {presets,checkConfig,complete}=await import(pathToFileURL(path.join(directory,'windows','model.mjs')).href);
    const configs=await profileRequest({action:'loadModels',slot:0});
    const provider=payload.provider || configs.active || 'gpt';
    if(!Object.hasOwn(presets,provider))throw Error('服务无效。');
    const saved=configs[provider]?JSON.parse(configs[provider]):presets[provider];
    if(action==='models')return {provider,endpoint:saved.endpoint,format:saved.format,model:saved.model,hasKey:!!saved.key};
    const config={endpoint:payload.endpoint.trim(),format:payload.format,model:payload.model.trim(),
      key:payload.key || (saved.endpoint===payload.endpoint.trim()?saved.key:'') || ''};
    checkConfig(config);
    if(!payload.key && saved.key && saved.endpoint!==config.endpoint)throw Error('更换端点后请重新输入该端点的密钥。');
    if(action==='testModel'){
      const reply=await complete(config,'Return only JSON {"ok":true}.',{test:true},undefined,net.fetch.bind(net));
      if(reply.ok!==true)throw Error('模型返回格式不符。');return true;
    }
    configs[provider]=JSON.stringify(config);configs.active=provider;
    await profileRequest({action:'saveModels',slot:0,values:configs});return true;
  }
  if(action==='load')return initial?profileRequest({action:'import',file:initial.file,slot}):profileRequest({action,slot});
  if(action==='import' || action==='attachment'){
    const material=action==='import';
    const result=await dialog.showOpenDialog(window,{properties:['openFile'],filters:[{name:material?'Markdown 资料':'简历',extensions:material?['md']:['pdf','docx','doc']}]});
    if(result.canceled)return null;
    return material?profileRequest({action:'import',slot,file:result.filePaths[0]}):result.filePaths[0];
  }
  if(action==='save'){if(!initial)await profileRequest({action,slot,values});return true;}
  if(action==='open'){
    if(!initial)await profileRequest({action:'save',slot,values});
    const config=await profileRequest({action:'loadModels',slot:0});
    if(!config[config.active])throw Error('请先在模型服务中保存配置。');
    const engine=payload.engine || 'browser-use';
    if(!['browser-use','agent-browser'].includes(engine))throw Error('浏览器引擎无效。');
    return start(payload.url,values,slot,engine,JSON.parse(config[config.active]));
  }
  const task=tasks.get(payload.taskId);
  if(!task || task.slot!==slot || task.progress.status==='ended' || task.progress.ended)throw Error('该标签页会话已结束。');
  if(action==='retry'){
    if(Object.entries(task.values).some(([k,v])=>values[k]!==v))throw Error('当前申请只能补充缺少的资料。');
    command({action,taskId:task.id,profile:values});task.values=values;return true;
  }
  if(action==='focus' || action==='end'){command({action:action==='end'?'close':action,taskId:task.id});return true;}
  throw Error('操作无效。');
});
app.whenReady().then(()=>{
  app.setAppUserModelId('CareerDesk.Desktop');
  window=new BrowserWindow({width:1136,height:800,minWidth:760,minHeight:600,show:false,
    title:'CareerDesk · 求职工作台',backgroundColor:'#f6f9f5',icon:path.join(__dirname,'logo.png'),
    webPreferences:{preload:path.join(__dirname,'preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true}});
  window.on('closed',()=>{waitingLogin.clear();showLogin();});
  window.removeMenu();
  window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  window.webContents.on('will-navigate',event=>event.preventDefault());
  window.once('ready-to-show',()=>window.show());
  window.loadFile(indexFile);
});
app.on('window-all-closed',()=>{if(worker)worker.stdin.end();app.quit();});
