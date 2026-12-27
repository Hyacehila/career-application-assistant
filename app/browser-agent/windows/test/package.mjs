import { checkWorkbench,clickTask } from './workbench.mjs';
import assert from 'node:assert/strict';
import { CDP,Page } from '@browser_use/pi';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdtemp,readFile,mkdir,writeFile,rename,rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { openChrome } from '../chrome.mjs';
import { complete,presets } from '../model.mjs';
import { testDecision,officialGPT,profileRequest } from './campus-model.mjs';
import { checkPackage,checkProgramText } from '../check-package.mjs';
const campus=!process.argv.includes('--applications');
const [desktopPath,evidence]=process.argv.slice(2).filter(arg=>!arg.startsWith('--'));
if(!desktopPath)throw Error('请提供要测试的 CareerDesk.exe 路径。');
const {adaptivePage,profileFor,expectedFor}=campus?{}:await import('./adaptive.mjs');
const root=await mkdtemp(path.join(tmpdir(),'careerdesk-package-'));
const reuse=process.argv.includes('--reuse');
const complex=process.argv.includes('--complex');
const liveGPT=process.argv.includes('--live-gpt');
const keyGuards=process.argv.includes('--key-guards');
const existing=process.argv.includes('--existing');
const workbench=process.argv.includes('--workbench');
const workspace=process.argv.includes('--workspace');
const resumeImport=process.argv.includes('--resume-import');
if(resumeImport && (!campus || liveGPT || keyGuards || workspace || workbench))
  throw Error('简历导入测试只使用隔离的本机模型。');
if(workspace && (!campus || liveGPT || keyGuards || workbench))throw Error('桌面功能测试只使用隔离的模拟环境。');
if(workbench && (!campus || liveGPT || keyGuards))throw Error('工作台测试只使用本地虚构资料与模拟模型。');
if(existing && (liveGPT || campus || keyGuards))throw Error('主 Chrome 测试仅支持 --applications --existing 隔离的本地模型。');
if(liveGPT && process.argv.includes('--recover'))throw Error('恢复验证仅使用隔离的虚构服务。');
if(keyGuards && (liveGPT || !campus))throw Error('密钥隔离测试只允许虚构凭据和回环服务。');
if(liveGPT && !complex && !campus)throw Error('--live-gpt requires --complex or --campus');
const noForeground=process.argv.includes('--no-foreground');
const focus=process.argv.includes('--focus') || noForeground;
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,attempts=160){
  for(let i=0;i<attempts;i++){const value=await fn().catch(()=>null);if(value)return value;await wait(150);}
  throw Error('Condition timed out');
}
async function connect(dir,requiredPage){
  // A closing WebView2 process can briefly accept connections on its old
  // endpoint after the desktop host exits. Re-read the marker until the
  // requested page is available on the same live connection.
  return until(async()=>{
    const [port,route]=(await readFile(path.join(dir,'DevToolsActivePort'),'utf8')).trim().split(/\r?\n/);
    const cdp=await CDP.connect('ws://127.0.0.1:'+port+route);
    if(!requiredPage)return cdp;
    try{
      const {targetInfos}=await cdp.send('Target.getTargets');
      const tab=targetInfos.find(t=>t.type==='page' && t.url.includes(requiredPage));
      if(tab)return {app:cdp,ui:await Page.attach(cdp,tab.targetId)};
    }catch(error){cdp.close();throw error;}
    cdp.close();
  });
}
async function find(cdp,part){
  const info=await until(async()=>(await cdp.send('Target.getTargets')).targetInfos.find(t=>t.type==='page' && t.url.includes(part)));
  return Page.attach(cdp,info.targetId);
}
const calls={openai:0,anthropic:0};
let throttle=false;
let temporaryLimit=0;
let holdRequest=false,releaseReply;
let brokenDecision=campus && process.argv.includes('--recover');
const server=createServer((req,res)=>{
  let raw='';req.on('data',d=>raw+=d);req.on('end',()=>{
    const body=JSON.parse(raw),anthropic=!!body.system;
    assert.ok((anthropic?req.headers['x-api-key']:req.headers.authorization)===(anthropic?'synthetic-token':'Bearer synthetic-token'));
    assert.equal(anthropic?body.output_config?.effort:body.reasoning_effort,'low');
    calls[anthropic?'anthropic':'openai']++;
    const input=JSON.parse(body.messages.at(-1).content);
    if(brokenDecision && !input.test){
      // Simulate an unusable service through its first actual planning turn.
      // A failed optional comparison alone must not abort all other fields.
      const optional=input.task==='match' || input.task==='aliases';
      if(!optional)brokenDecision=false;
      console.log('Injected invalid model reply',input.task || 'planner');
      res.writeHead(200,{'Content-Type':'application/json'});
      res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({ok:true})}}]}));
      return;
    }
    const target=input.controls?.find(c=>c.name==='姓名' && !c.hasValue);
    if(throttle && target && anthropic){res.statusCode=429;res.end(JSON.stringify({error:{code:'rate_limit_exceeded'}}));return;}
    if(target && anthropic && temporaryLimit===0){
      temporaryLimit++;
      res.writeHead(429,{'content-type':'application/json','retry-after':'1'});
      res.end(JSON.stringify({error:{code:'rate_limit_exceeded'}}));
      return;
    }
    const supplement=input.controls?.find(c=>c.name==='到岗安排说明' && !c.hasValue);
    const supplementKey='label:到岗安排说明';
    const answer=JSON.stringify(campus?testDecision(input):input.test?{ok:true}:target?{action:'fill',key:'name',ref:target.ref}:
      supplement && input.fields.includes(supplementKey)?{action:'fill',key:supplementKey,ref:supplement.ref}:{action:'done'});
    const reply=()=>{
      if(res.destroyed)return;
      res.setHeader('Content-Type','application/json');
      res.end(JSON.stringify(anthropic?{content:[{type:'text',text:answer}]}:{choices:[{message:{content:answer}}]}));
    };
    if(target && holdRequest){holdRequest=false;releaseReply=reply;return;}
    reply();
  });
});
if(!keyGuards && (!liveGPT || !campus))await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
// Only this isolated test host enables a loopback DevTools endpoint.
const userData=path.join(root,'CareerDesk','WebView2','EBWebView');
const env={...process.env,LOCALAPPDATA:root,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port=0 --remote-debugging-address=127.0.0.1'};
// The isolated WebView can be covered by another window during a resize.
// Keep its drawing surface active without bringing it to the foreground.
if(evidence)env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS+=' --disable-backgrounding-occluded-windows';
delete env.WEBVIEW2_USER_DATA_FOLDER;
const executable=path.resolve(desktopPath);
const startDesktop=()=>spawn(executable,[],{env,stdio:'ignore'});
let processHandle=startDesktop();
let ui,app,chrome;
let phase='startup';
async function reloadWorkbench(){
  // Discard the previous document before looking for restored task state.
  await ui.cdp('Page.enable');
  const loaded=app.waitFor('Page.loadEventFired',{sessionId:ui.sessionId});
  await ui.cdp('Page.reload');
  await loaded;
  await ui.waitFor(()=>window.desk && document.getElementById('profileName')?.dataset.loaded==='true' &&
    document.querySelector('main')?.inert===false);
}
async function screenshot(name,width,height,scale=1){
  if(!evidence)return;
  phase='screenshot '+name;
  await mkdir(evidence,{recursive:true});
  await ui.cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:scale,mobile:false});
  try{
    await ui.evaluate(async()=>{
      await document.fonts.ready;
      // An occluded window may not advance its animation timeline.
      // Freeze only the finite entrance transitions for the screenshot.
      for(const animation of document.getAnimations()){
        if(animation.effect.getTiming().iterations!==Infinity)animation.finish();
      }
    });
    await wait(180);
    if(name.startsWith('parallel'))assert.ok(await ui.evaluate(()=>{
      const visible=['monitor','runPanel','newApplication'].filter(id=>document.getElementById(id).checkVisibility());
      return visible.length===1 && visible[0]!=='newApplication';
    }),'Applications list and detail pages must be mutually exclusive');
    if(name==='review-fields.png' || name==='review-fields-760.png')assert.ok(await ui.evaluate(()=>{
      const button=document.getElementById('applySupplements');
      return button.checkVisibility() && button.getBoundingClientRect().bottom<=innerHeight;
    }),'The single supplement and its action must fit at the default size');
    if(name.startsWith('task-list'))assert.ok(await ui.evaluate(()=>[...document.querySelectorAll('.taskRow')].every(row=>{
      const view=row.querySelector('.viewTask'),remove=row.closest('li').querySelector('.taskDelete');
      return view.checkVisibility() && view.getBoundingClientRect().right<=remove.getBoundingClientRect().left+1 &&
        row.scrollWidth<=row.clientWidth+1;
    })),'Opening details must remain visible and distinct from deleting');
    const capture=()=>ui.cdp('Page.captureScreenshot',{format:'png'});
    let image;
    try{image=await capture();}
    catch(error){
      if(!error.message.startsWith('CDP Page.captureScreenshot exceeded '))throw error;
      // Repaint the test viewport once. Never retry a click or a form action.
      console.log('Retrying screenshot after viewport reset',name);
      await ui.cdp('Emulation.clearDeviceMetricsOverride');
      await ui.cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:scale,mobile:false});
      await wait(250);
      image=await capture();
    }
    const png=Buffer.from(image.data,'base64');
    assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[width*scale,height*scale],name+' viewport size');
    await writeFile(path.join(evidence,name),png);
    assert.ok(await ui.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+' horizontal overflow');
  }finally{await ui.cdp('Emulation.clearDeviceMetricsOverride');}
}
let previousBrowser,previousPage;
const firstURL='https://careerdesk-fixture.invalid/jobs/1';
const photoFile=path.join(root,'synthetic-photo.png');
const missingPhoto=path.join(root,'unavailable-photo.png');
await writeFile(photoFile,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/694AAAAASUVORK5CYII=','base64'));
const listing=(company,position)=>'<div class="job-form__title"><div class="heading-demo"><div class="company-name-demo">'+company+'</div><div class="job-info-demo"><div class="title-demo">'+position+'</div></div></div></div>';
const form=listing('云帆科技','平台研发工程师')+'<h1>申请表</h1><form onsubmit="window.sent=true;return false"><label>姓名<input required></label><button>提交申请</button></form>';
const rankRow=index=>`<fieldset><legend>第 ${index} 条</legend><label>成绩分位<input id="rank-${index}" role="combobox" readonly required aria-expanded="false" aria-controls="rank-options-${index}" onclick="openRank(this)"></label>
  <ul id="rank-options-${index}" role="listbox" hidden><li role="option" onclick="chooseRank(this)">前 10%</li><li role="option" onclick="chooseRank(this)">30%～50%</li></ul></fieldset>`;
const formWithSupplement=form.replace(listing('云帆科技','平台研发工程师'),listing('青禾智能','智能体工程师（校招）')).replace('<button>','<label>到岗安排说明<textarea required></textarea></label>'+
  '<label>是否接受岗位调剂<select required><option value="">请选择</option><option>是</option><option>否</option></select></label>'+
  '<div><span>预计获取双证时间</span><select required aria-label="年"><option value="">请选择</option><option>2028</option></select>'+
    '<select required aria-label="月"><option value="">请选择</option><option>07</option><option>09</option></select></div>'+
  '<section><h2>教育经历</h2>'+rankRow(1)+rankRow(2)+'</section>'+
  '<section><label>上传证件照<input id="photo" type="file" required hidden onchange="savePhoto(this)"></label><output id="photo-name"></output><output id="photo-status"></output></section><button>');
const login='<dialog open aria-label="用户登录"><label>验证码<input autocomplete="one-time-code"></label><button type=button id=sign-in>模拟本人登录</button></dialog>';
const loginPage=login+`<script>
  function openRank(input){
    for(const menu of document.querySelectorAll('[role=listbox]'))menu.hidden=true;
    for(const control of document.querySelectorAll('[role=combobox]'))control.setAttribute('aria-expanded','false');
    input.setAttribute('aria-expanded','true');
    document.getElementById(input.getAttribute('aria-controls')).hidden=false;
  }
  function chooseRank(option){
    const menu=option.parentElement;
    const input=document.querySelector('[aria-controls='+menu.id+']');
    input.value=option.textContent;
    input.setAttribute('aria-expanded','false');
    menu.hidden=true;
  }
  function savePhoto(input){
    document.getElementById('photo-name').textContent=input.files[0]?.name||'';
    document.getElementById('photo-status').textContent=input.files.length?'上传成功':'';
  }
  document.getElementById('sign-in').onclick=()=>{document.body.innerHTML=${JSON.stringify(formWithSupplement)};};
</script>`;
const chromeRoot=path.join(root,'CareerDesk','AgentChrome');
async function servePage(cdp,page,url,html){
  await page.cdp('Fetch.enable',{patterns:[{urlPattern:url,requestStage:'Request'}]});
  const intercepted=cdp.waitFor('Fetch.requestPaused',{sessionId:page.sessionId});
  const navigation=page.cdp('Page.navigate',{url});
  const req=await intercepted;
  await page.cdp('Fetch.fulfillRequest',{requestId:req.requestId,responseCode:200,
    responseHeaders:[{name:'Content-Type',value:'text/html; charset=utf-8'}],body:Buffer.from(html).toString('base64')});
  await navigation;await page.cdp('Fetch.disable');
}

let observer;
async function owner(sample=false){
  const {processInfo}=await chrome.send('SystemInfo.getProcessInfo');
  const pid=processInfo.find(info=>info.type==='browser')?.id;
  assert.ok(Number.isSafeInteger(pid) && pid>0);
  if(observer?.pid!==pid || observer?.app!==processHandle.pid){
    observer?.child.stdin.end();
    const child=spawn('pwsh',['-NoProfile','-File',path.resolve('windows/test/foreground.ps1'),String(pid),String(processHandle.pid),'-Watch'],
      {windowsHide:true,stdio:['pipe','pipe','inherit']});
    observer={pid,app:processHandle.pid,child,lines:createInterface({input:child.stdout})[Symbol.asyncIterator]()};
  }
  observer.child.stdin.write(sample?'sample\n':'check\n');
  const answer=await observer.lines.next();
  if(answer.done)throw Error('Foreground observer disconnected');
  const exit=Number(answer.value);
  if(sample)return exit;
  return ['browser','other','none','workbench','test helper','inactive desktop'][exit];
}
async function testFocus(pages,reminder){
  const windowFor=page=>chrome.send('Browser.getWindowForTarget',{targetId:page.targetId});
  const foreground=page=>page.evaluate(()=>document.visibilityState==='visible' && document.hasFocus());
  const bringApp=async()=>{
    await app.send('Target.activateTarget',{targetId:ui.targetId});
    await ui.cdp('Page.bringToFront');
    await ui.waitFor(()=>!document.querySelector('main').inert);
  };
  async function minimize(page){
    const {windowId}=await windowFor(page);
    await chrome.send('Browser.setWindowBounds',{windowId,bounds:{windowState:'minimized'}});
    await until(async()=>(await windowFor(page)).bounds.windowState==='minimized',36);
  }
  async function verify(page){
    try{
      await until(async()=>await foreground(page) && (await windowFor(page)).bounds.windowState!=='minimized',105);
    }catch(error){
      console.log('Window activation failed',phase,await owner(),(await windowFor(page)).bounds.windowState,
        await page.evaluate(()=>[document.visibilityState,document.hasFocus()]),
        await reminder.evaluate(()=>document.getElementById('loginTarget')?.textContent).catch(()=>null));
      throw error;
    }
    // This test helper asks only whether the foreground HWND belongs to the
    // isolated fixture browser. It does not inspect any window title.
    await ui.waitFor(()=>!document.querySelector('main').inert);
    const current=await owner();
    if(current!=='browser')console.log('Window after switch',phase,{owner:current,
      focused:await foreground(page),uiFocused:await foreground(ui),reminder:await reminder.evaluate(()=>[document.hidden,document.querySelector('#loginTarget').textContent]).catch(()=>null)});
    assert.equal(current,'browser','The visible application tab did not own the foreground window');
    assert.ok(await foreground(page));
  }
  phase='minimized login reminder';
  const unavailable=value=>value==='none' || value==='inactive desktop';
  if(noForeground)for(const [index,page] of pages.entries()){
    await page.evaluate(i=>{document.title='CareerDesk-check-'+i;},index);
  }
  await minimize(pages[0]);
  await app.send('Target.activateTarget',{targetId:reminder.targetId});
  await reminder.cdp('Page.bringToFront');
  const before=await owner();
  console.log('Starting minimized login test',before,await reminder.evaluate(()=>[document.visibilityState,document.hasFocus()]));
  if(noForeground)assert.ok(unavailable(before),'Use --focus on an interactive desktop.');
  else assert.ok(!unavailable(before),'Use --no-foreground on a desktop without input.');
  await reminder.evaluate(()=>document.querySelector('#loginFocus').click());
  if(noForeground){
    // This is a separate negative test. Restoring the window must not be
    // reported as a successful foreground switch when Windows cannot verify it.
    await until(async()=>await reminder.evaluate(()=>!document.querySelector('#loginFocus').disabled &&
      document.querySelector('#loginTarget').textContent.includes('前台窗口')));
    assert.notEqual((await windowFor(pages[0])).bounds.windowState,'minimized');
    assert.ok(unavailable(await owner()));
    assert.equal(await owner(true),0,'The login reminder must restore the correct tab');
    await reminder.evaluate(()=>document.querySelector('#loginLater').click());
    for(const index of [1,0]){
      await minimize(pages[index]);
      await clickTask(ui,index+1);
      await ui.waitFor(()=>!document.querySelector('#focus').hidden && !document.querySelector('main').inert);
      await ui.evaluate(()=>document.querySelector('#focus').click());
      await until(async()=>await ui.evaluate(()=>!document.querySelector('main').inert &&
        document.querySelector('#message').textContent.includes('前台窗口')));
      assert.notEqual((await windowFor(pages[index])).bounds.windowState,'minimized');
      assert.ok(unavailable(await owner()));
      assert.equal(await owner(true),index,'The restored Chrome window must select the requested tab');
    }
    assert.equal(await ui.evaluate(()=>document.querySelector('#stage').textContent),'请在 Chrome 登录');
    console.log('No foreground: restored windows and selected both tabs; login and workbench switches explicitly reported unverified foreground.');
    return;
  }
  await verify(pages[0]);
  await until(async()=>!(await app.send('Target.getTargets')).targetInfos.some(t=>t.targetId===reminder.targetId),25);
  for(const index of [1,0,1,0]){
    phase='focus application '+index;
    if(index===0)await minimize(pages[0]);
    await bringApp();
    await clickTask(ui,index+1);
    await ui.waitFor(()=>!document.querySelector('#focus').hidden && !document.querySelector('main').inert);
    await ui.evaluate(()=>document.querySelector('#focus').click());
    await verify(pages[index]);
    assert.equal(await foreground(pages[1-index]),false);
    await ui.waitFor(()=>!document.querySelector('main').inert);
    assert.equal(await ui.evaluate(()=>document.querySelector('#message').textContent),'');
  }
  phase='multiple Chrome windows';
  const {targetId}=await chrome.send('Target.createTarget',{url:'about:blank',newWindow:true});
  const extra=await Page.attach(chrome,targetId);
  try{
    assert.notEqual((await windowFor(extra)).windowId,(await windowFor(pages[0])).windowId);
    await extra.cdp('Page.bringToFront');
    await minimize(pages[0]);
    await bringApp();
    await ui.evaluate(()=>document.querySelector('#focus').click());
    await verify(pages[0]);
    assert.equal(await foreground(extra),false);
  }finally{await chrome.send('Target.closeTarget',{targetId});}
  assert.equal(await pages[0].evaluate(()=>document.querySelector('input').value),'');
  assert.equal(await pages[1].evaluate(()=>document.querySelector('input').value),'虚构样本1');
  console.log('Focus verified: foreground Chrome PID, login reminder, switching between tasks and restoring minimized windows.');
}

// The real account is read only on explicit opt-in. The desktop app reads
// an isolated DPAPI store when creating a task. Never inject a key into the
// renderer, command line, log, screenshots or a mock provider request.
async function withTestModels(start){
  if(!liveGPT && !campus)return start();
  const original=await helperRequest({action:'loadModels',slot:0});
  let values;
  if(liveGPT){
    const config=await officialGPT(executable);
    const checked=await checkPackage(path.dirname(executable),{credential:config.key});
    console.log('PASS package file list and credential scan',{files:checked});
    values={active:'gpt',gpt:JSON.stringify(config)};
  }else{
    values={active:'custom',custom:JSON.stringify({endpoint:'http://127.0.0.1:'+server.address().port+'/model',
      format:'openai',model:'synthetic',key:'synthetic-token'})};
  }
  try{
    await helperRequest({action:'saveModels',slot:0,values});
    return await start();
  }finally{
    await helperRequest({action:'saveModels',slot:0,values:original});
  }
}
async function concurrentApplications(ipc){
  const runs=[];
  const prior=chrome.observeEvent;
  chrome.observeEvent=(method,params,session)=>{
    const run=runs.find(item=>item.page.sessionId===session);
    if(!run || method!=='Fetch.requestPaused' || params.request.method!=='POST'){
      prior?.(method,params,session);return;
    }
    if(params.request.url===run.url+'/draft')run.drafts.push(JSON.parse(params.request.postData));
    else run.unexpectedWrites++;
    void run.page.cdp('Fetch.fulfillRequest',{requestId:params.requestId,responseCode:200,body:'e30='});
  };
  try{
    for(const index of [0,1]){
      const variant=Boolean(index),url='https://careerdesk-fixture.invalid/jobs/adaptive-'+(variant?'b':'a');
      const {targetId}=await chrome.send('Target.createTarget',{url:'about:blank'});
      const page=await Page.attach(chrome,targetId);
      await servePage(chrome,page,url,adaptivePage.replace('<h1>',(variant?listing('松林软件','后端开发工程师'):listing('远山科技','数据分析师'))+'<h1>'));
      await page.waitFor(()=>window.answers && !!window.audit);
      await page.cdp('Fetch.enable',{patterns:[{urlPattern:url+'/*',requestStage:'Request'}]});
      runs.push({index,variant,url,page,drafts:[],unexpectedWrites:0});
    }
    for(const run of runs)await ipc({action:'save',slot:run.index,values:profileFor(run.variant)});
    await reloadWorkbench();
    await ui.waitFor(()=>document.querySelector('#newTask')?.hidden===false && !document.querySelector('main').inert);
    const start=async run=>{
      await ui.evaluate(()=>document.getElementById('newTask').click());
      await ui.waitFor(()=>!document.getElementById('newApplication').hidden && !document.querySelector('main').inert);
      await ui.evaluate(index=>{
        const field=document.getElementById('slot');
        if(field.value!==String(index)){field.value=String(index);field.dispatchEvent(new Event('change'));}
      },run.index);
      await ui.waitFor(()=>!document.querySelector('main').inert);
      assert.equal(await ui.evaluate(()=>document.querySelector('#slot').value),String(run.index));
      await ui.evaluate(url=>{
        document.getElementById('url').value=url;
        document.getElementById('open').click();
      },run.url);
      await ui.waitFor(()=>!document.querySelector('main').inert && !document.getElementById('runPanel').hidden);
      const task=(await ipc({action:'state'})).tasks.find(item=>item.url===run.url);
      const {degree,...stored}=profileFor(run.variant);
      stored['label:教育经历[1].学历']=degree;
      assert.deepEqual(await ipc({action:'load',slot:run.index}),stored);
      // Neither a background check nor a marketing opt-in is a profile fact.
      const expected={...stored};
      delete expected['label:同意背景调查'];
      delete expected['label:接收营销推送'];
      assert.deepEqual(task.values,expected);
      run.task=task.id;
    };
    await withTestModels(async()=>{
      for(const run of runs)await start(run);
    });
    const states=async()=>{
      const {tasks}=await ipc({action:'state'});
      return runs.map(run=>tasks.find(task=>task.id===run.task).progress);
    };
    await reloadWorkbench();
    await ui.waitFor(()=>document.querySelectorAll('.taskRow').length===4 && !document.querySelector('main').inert);
    await until(async()=>(await states()).every(event=>event.verified>=2 && ['filling','model_wait'].includes(event.status)));
    phase='concurrent task activity';
    assert.equal(await ui.evaluate(()=>document.querySelector('.taskEntry').dataset.tone),'attention');
    await screenshot('parallel-list.png',984,692);
    const repeated=(await ipc({action:'state'})).tasks.filter(t=>t.progress.job?.position==='平台研发工程师');
    assert.equal(repeated.length,2);
    for(const task of repeated){
      await clickTask(ui,task.id,'delete');
      const help=await ui.evaluate(()=>document.getElementById('entryHelp').textContent);
      assert.ok(help.includes('平台研发工程师 · 简历 '+(task.slot===0?'A':'B')));
      await ui.evaluate(()=>document.getElementById('entryCancel').click());
    }
    assert.equal((await ipc({action:'state'})).tasks.length,4);
    await clickTask(ui,runs[0].task);
    await ui.waitFor(()=>document.getElementById('activityLog')?.children.length>=2);
    await screenshot('parallel.png',984,692);
    await screenshot('parallel-760.png',760,640);
    await clickTask(ui,runs[1].task);
    await screenshot('parallel-last-760.png',760,640);
    const began=Date.now();
    let reported=0;
    const last=runs.map(()=>({time:began}));
    const terminal=event=>['needs_review','review','stopped'].includes(event.status);
    for(;;){
      const current=await states();
      const now=Date.now();
      for(const [index,event] of current.entries()){
        if(terminal(event))continue;
        const signature=JSON.stringify([event.steps,event.verified,event.written,event.draft,runs[index].drafts.length]);
        if(last[index].signature!==signature)last[index]={time:now,signature};
        if(now-last[index].time>90000)throw Error('Task '+index+' made no progress for 90 seconds');
      }
      if(Date.now()-reported>=30000){
        console.log('Parallel progress',Math.round((Date.now()-began)/1000),current.map((event,i)=>({
          task:i,status:event.status,steps:event.steps,verified:event.verified,required:event.coverage?.required,
          filled:event.coverage?.filled,last:event.info || event.activity?.[0]?.text,draft:event.draft,writes:runs[i].drafts.length
        })));
        reported=Date.now();
      }
      if(current.every(terminal))break;
      if(now-began>720000)throw Error('Concurrent applications exceeded twelve minutes');
      await wait(250);
    }
    console.log('Parallel applications finished',{seconds:Math.round((Date.now()-began)/1000),liveGPT});
    for(const [index,progress] of (await states()).entries()){
      const run=runs[index],expected=expectedFor(run.variant);
      const {answers,audit}=await run.page.evaluate(()=>({answers:window.answers(),audit:window.audit}));
      const missing=Object.keys(expected).filter(key=>JSON.stringify(expected[key])!==JSON.stringify(answers[key]));
      console.log('Packaged simultaneous application',{task:run.index,missing,steps:progress.steps,covered:progress.coverage,
        status:progress.status,code:progress.code,reasons:progress.reasons,draft:progress.draft,writes:run.drafts.length});
      assert.equal(run.unexpectedWrites,0);
      assert.ok(!audit.some(item=>['forbidden','submit','premature'].includes(item)),JSON.stringify(audit));
      assert.deepEqual(answers,expected);
      assert.deepEqual(run.drafts.at(-1),expected);
      assert.equal(progress.draft,'confirmed');
      assert.equal(progress.status,'review');
      assert.equal(progress.coverage.filled,progress.coverage.required);
      assert.ok(progress.coverage.required>=16);
      assert.ok(progress.activity.length>=2 && progress.activity.length<=10);
    }
    await screenshot('review.png',984,692);
    assert.equal(await ui.evaluate(()=>document.getElementById('focus').classList.contains('primary')),true);
    assert.equal(await ui.evaluate(()=>document.getElementById('retry').classList.contains('primary')),false);
  }finally{chrome.observeEvent=prior;}
}
const helperRequest=request=>profileRequest(executable,request,env);
// Isolated store, throwaway credentials and loopback only. Do not echo the
// network payload or the model store in assertion failures.
async function checkKeyGuards(){
  const first='fixture-'+randomUUID(),second='fixture-'+randomUUID();
  // Intercept all preset requests in memory. Only loopback receives real HTTP.
  const formats=[...Object.values(presets).filter(preset=>preset.endpoint),
    ...['openai','anthropic'].map(format=>({format,endpoint:'http://127.0.0.1/v1',model:'synthetic'}))];
  for(const preset of formats){
    const result=await complete({...preset,key:first},'Output JSON.',{test:true},undefined,async(url,request)=>{
      const data=JSON.parse(request.body);
      const anthropic=preset.format==='anthropic';
      assert.equal(request.redirect,'error');
      assert.equal(url,preset.endpoint);assert.equal(data.model,preset.model);
      assert.equal(anthropic?data.output_config?.effort:data.reasoning_effort,'low');
      assert.ok(anthropic?request.headers['x-api-key']===first && !request.headers.authorization:
        request.headers.authorization==='Bearer '+first && !request.headers['x-api-key']);
      assert.equal(anthropic?data.system:data.messages[0].content,'Output JSON.');
      assert.equal(data.messages.at(-1).role,'user');
      const text=JSON.stringify({ok:true});
      return Response.json(anthropic?{content:[{type:'text',text}]}:{choices:[{message:{content:text}}]});
    });
    assert.equal(result.ok,true);
  }
  const checked=await checkPackage(path.dirname(executable),{credential:first});
  assert.ok(checked>0);
  for(const filename of ['models.bin','.env.local','personal.key','profile-0.bin','archive.bin','browser.bin']){
    const testFolder=await mkdtemp(path.join(root,'forbidden-'));
    await writeFile(path.join(testFolder,filename),'no credential');
    await assert.rejects(checkPackage(testFolder),/清单以外/u);
  }
  for(const literal of ['sk-'+'proj-'+first,'apiKey="'+first+'"','Bearer '+second]){
    assert.throws(()=>checkProgramText(literal),/疑似密钥/u);
  }
  checkProgramText("const apiKey=process.env.API_KEY; headers.authorization='Bearer '+apiKey;");
  console.log('PASS package credential and extra file checks',{files:checked,rejected:9,lowEffortFormats:formats.length});
  const observations=[];
  let fail=false,redirect='',wrongEffort=false,invalidBody=false;
  const listener=(req,res)=>{
    let text='';
    req.on('data',chunk=>{text+=chunk;});
    req.on('end',()=>{
      let body;
      try{body=JSON.parse(text);}catch{res.writeHead(400);res.end();return;}
      const anthropic=typeof body.system==='string';
      const auth=req.headers.authorization,token=req.headers['x-api-key'];
      const matches=key=>anthropic?!auth && token===key:!token && auth==='Bearer '+key;
      const credential=matches(first)?'first':matches(second)?'second':!auth && !token?'none':'unexpected';
      const basic=Object.keys(body).sort().join(',')==='messages,model' &&
        body.messages?.[0]?.role==='system' && body.messages[1]?.role==='user';
      observations.push({target:'http://127.0.0.1:'+req.socket.localPort+req.url,credential,
        format:anthropic?'anthropic':basic?'openai-basic':'openai',low:(anthropic?body.output_config?.effort:body.reasoning_effort)==='low'});
      if(redirect){res.writeHead(307,{Location:redirect});res.end();return;}
      if(invalidBody){res.writeHead(200,{'Content-Type':'text/html'});res.end('invalid response '+second);return;}
      if(fail || wrongEffort && !basic){
        res.writeHead(wrongEffort?400:401,{'Content-Type':'application/json'});
        res.end(JSON.stringify({error:{param:wrongEffort?'reasoning_effort':'api_key'}}));return;
      }
      const answer=JSON.stringify({ok:true});
      res.setHeader('Content-Type','application/json');
      res.end(JSON.stringify(anthropic?{content:[{type:'text',text:answer}]}:{choices:[{message:{content:answer}}]}));
    });
  };
  const servers=[createServer(listener),createServer(listener)];
  try{
    await Promise.all(servers.map(s=>new Promise(resolve=>s.listen(0,'127.0.0.1',resolve))));
    const [a,b]=servers.map(s=>'http://127.0.0.1:'+s.address().port+'/model');
    const alt=a+'/other';
    const ipc=payload=>ui.evaluate(payload=>window.desk.request(payload),payload);
    const saved=()=>helperRequest({action:'loadModels',slot:0});
    const ready=()=>until(()=>ui.evaluate(()=>document.getElementById('profileName')?.dataset.loaded==='true' &&
      !document.querySelector('main').inert && !document.getElementById('saveModel').disabled));
    const click=async id=>{
      await ready();
      assert.ok(await ui.evaluate(id=>{
        const button=document.getElementById(id);
        if(!button.checkVisibility() || button.disabled)return false;
        button.click();return true;
      },id),id);
      await ready();
    };
    const set=(id,value,event='input')=>ui.evaluate(({id,value,event})=>{
      const input=document.getElementById(id);input.value=value;
      if(event)input.dispatchEvent(new Event(event,{bubbles:true}));
    },{id,value,event});
    const empty=()=>ui.evaluate(()=>document.getElementById('modelKey').value==='');
    const reusable=()=>ui.evaluate(()=>document.getElementById('modelKey').dataset.saved==='true');
    const message=()=>ui.evaluate(()=>document.getElementById('message').textContent);
    const expectRequest=async(target,credential,format='openai',success=true)=>{
      const count=observations.length;
      await click('testModel');
      assert.equal(observations.length,count+1);
      const observed=observations.at(-1);
      assert.ok(observed.target===target && observed.credential===credential && observed.format===format && observed.low===(format!=='openai-basic'),
        'Unexpected endpoint, credential, request format or effort');
      assert.equal(/连接成功/u.test(await message()),success);
    };
    const checkStored=async(target,key)=>{
      const configs=await saved();
      const internal=JSON.parse(configs.custom || '{}');
      assert.ok(configs.active==='custom' && internal.endpoint===target && internal.key===key);
      const view=await ipc({action:'models'});
      assert.ok(!('key' in view) && view.hasKey===Boolean(key) && view.endpoint===target);
      assert.ok(!JSON.stringify(view).includes(first) && !JSON.stringify(view).includes(second));
    };
    await ready();
    assert.deepEqual(await ui.evaluate(()=>({
      href:location.href,hasNode:typeof process!=='undefined' || typeof require!=='undefined',
      hasNative:typeof window.desk.native==='function',hasLogin:typeof window.desk.reminder==='function'
    })),{href:'https://careerdesk.invalid/index.html',hasNode:false,hasNative:false,hasLogin:false});
    await assert.rejects(ipc({action:'loadModels'}),/结束|无效/u);
    await assert.rejects(ipc({action:'load',slot:2}),/版本无效/u);
    await ui.evaluate(()=>{
      window.chrome.webview.postMessage(null);
      window.location.assign('/login.html');
    });
    await wait(300);
    assert.equal(await ui.evaluate(()=>location.pathname),'/index.html');
    assert.equal((await ipc({action:'models'})).hasKey,false);
    console.log('PASS WebView2 local origin, window boundary, profile slots and navigation');
    assert.ok(!Object.keys(await saved()).length);
    await ipc({action:'save',slot:1,values:{name:'测试资料'}});
    await click('navModel');
    const selectProvider=async id=>{await set('provider',id,'change');await ready();};
    const selection=()=>ui.evaluate(()=>['provider','modelName','format','endpoint'].map(id=>{
      const control=document.getElementById(id);
      return control.checkVisibility() && !control.disabled && !control.closest('details')?control.value:null;
    }));
    const options=await ui.evaluate(()=>Array.from(document.getElementById('provider').options,o=>o.value));
    assert.deepEqual(options,['gpt','deepseek','qwen','kimi','glm','gemini','claude','custom']);
    for(const id of options){
      const preset=presets[id];
      await selectProvider(id);
      assert.deepEqual(await selection(),[id,preset.model,preset.format,preset.endpoint]);
      assert.ok(await empty() && !await reusable());
      assert.ok(await ui.evaluate(()=>document.getElementById('resetModel').hidden));
      if(id!=='gpt')assert.ok(await ui.evaluate(()=>document.getElementById('keyHint').textContent.startsWith('已清空')));
      if(['qwen','gemini','custom'].includes(id))await selectProvider(id);
      if(id==='qwen')await screenshot('models-qwen.png',984,692);
      if(id==='gemini'){
        await screenshot('models-760.png',760,760);
        await screenshot('models-200.png',568,400,2);
      }
      if(id!=='custom')await set('modelKey',first);
    }
    assert.deepEqual(await selection(),['custom','','openai','']);
    await set('modelName','my-model');
    await set('endpoint','https://example.test/v1/chat/completions');
    await screenshot('models-custom.png',984,692);
    await selectProvider('qwen');
    await set('modelName','synthetic');await set('endpoint',a);await set('format','anthropic','change');
    await set('modelKey',first);
    await click('resetModel');
    assert.ok(await empty() && !await reusable());
    assert.deepEqual(await selection(),['qwen',presets.qwen.model,'openai',presets.qwen.endpoint]);
    assert.equal(observations.length,0);
    assert.ok(!Object.keys(await saved()).length);
    console.log('PASS always visible format and endpoint, presets, custom URL and reset',{providers:options.length});
    await selectProvider('custom');
    await set('modelKey',first);
    assert.ok(await empty());
    assert.ok(await ui.evaluate(()=>document.getElementById('keyHint').textContent.includes('端点')));
    await set('endpoint',a);
    await set('modelName','synthetic');
    await set('modelKey',first);
    await set('modelName','synthetic-other');
    assert.ok(!await empty());
    await expectRequest(a,'first');
    assert.ok(!Object.keys(await saved()).length);
    await set('endpoint',b);
    assert.ok(await empty() && !await reusable());
    await expectRequest(b,'none');
    await click('saveModel');
    await checkStored(b,'');
    await set('endpoint',a);
    await set('modelKey',first);
    fail=true;await expectRequest(a,'first','openai',false);fail=false;
    await set('endpoint',alt);
    assert.ok(await empty() && !await reusable());
    await expectRequest(alt,'none');
    await set('endpoint',a);
    assert.ok(await empty());
    await set('modelKey',first);await set('endpoint','');
    assert.ok(await empty());
    await set('endpoint',a);await set('modelKey',first);
    await set('provider','deepseek','change');
    assert.ok(await empty());await ready();
    await set('provider','custom','change');await ready();
    assert.ok(await empty());
    await set('endpoint',a);await set('modelKey',first);
    await click('navApply');assert.ok(await empty());
    await click('navModel');
    // Input entered for A cannot be re-used after a missed input event.
    const before=observations.length;
    for(const action of ['testModel','saveModel']){
      await set('endpoint',a);await set('modelKey',first);
      await set('endpoint',b,null);await click(action);
      assert.ok(/密钥|端点/u.test(await message()));
      await checkStored(b,'');
      const data={provider:'custom',endpoint:b,format:'openai',model:'synthetic',key:first,action};
      for(const keyTarget of [undefined,{provider:'custom',endpoint:a},{provider:'gpt',endpoint:b}]){
        let denied=false;
        try{await ipc({...data,keyTarget});}catch{denied=true;}
        assert.ok(denied);
      }
      await checkStored(b,'');
    }
    assert.equal(observations.length,before);
    await set('endpoint',a);await set('modelKey',first);
    await expectRequest(a,'first');
    await checkStored(b,'');
    await click('saveModel');
    assert.ok(await empty() && await reusable());
    await checkStored(a,first);
    assert.ok(!(await readFile(path.join(root,'CareerDesk','models.bin'))).includes(Buffer.from(first)));
    await expectRequest(a,'first');
    await set('endpoint',alt);
    assert.ok(!await reusable());
    await expectRequest(alt,'none');
    await set('endpoint',a);
    assert.ok(await empty() && await reusable());
    await expectRequest(a,'first');
    await set('endpoint',b);
    assert.ok(!await reusable());
    await expectRequest(b,'none');
    await set('format','anthropic','change');
    await expectRequest(b,'none','anthropic');
    await set('modelKey',second);
    await expectRequest(b,'second','anthropic');
    redirect=alt;
    await expectRequest(b,'second','anthropic',false);
    redirect='';
    await checkStored(a,first);
    await click('saveModel');await checkStored(b,second);
    await expectRequest(b,'second','anthropic');
    invalidBody=true;
    await expectRequest(b,'second','anthropic',false);invalidBody=false;
    assert.ok(!(await message()).includes(second) && (await message()).includes('JSON'));
    await set('format','openai','change');
    wrongEffort=true;
    await expectRequest(b,'second','openai',false);
    assert.match(await message(),/low.*基础参数/u);
    await set('format','openai-basic','change');
    await expectRequest(b,'second','openai-basic');
    wrongEffort=false;
    await click('saveModel');
    const basicConfig=await ipc({action:'models'});
    assert.ok(basicConfig.format==='openai' && basicConfig.basic && basicConfig.hasKey && !('key' in basicConfig));
    await ui.evaluate(()=>{
      for(const provider of ['deepseek','gpt','custom']){
        const field=document.getElementById('provider');
        field.value=provider;field.dispatchEvent(new Event('change',{bubbles:true}));
      }
    });
    await ready();await wait(300);
    assert.ok(await ui.evaluate(b=>document.getElementById('provider').value==='custom' &&
      document.getElementById('endpoint').value===b,b));
    assert.ok(await empty() && await reusable());
    await selectProvider('qwen');
    await set('modelName','saved-override');await set('endpoint',b);
    assert.ok(await empty() && !await reusable());
    await set('modelKey',second);
    await click('saveModel');
    await selectProvider('custom');
    assert.ok(await empty() && await reusable());
    assert.deepEqual(await selection(),['custom','synthetic-other','openai-basic',b]);
    await selectProvider('qwen');
    assert.deepEqual(await selection(),['qwen','saved-override','openai',b]);
    assert.ok(await empty() && await reusable());
    await click('resetModel');
    assert.ok(await empty() && !await reusable());
    await click('navApply');await click('navModel');
    assert.deepEqual(await selection(),['qwen','saved-override','openai',b]);
    assert.ok(await empty() && await reusable());
    await expectRequest(b,'second');
    assert.ok(observations.every(item=>item.credential!=='unexpected' &&
      (item.credential!=='first' || item.target===a) && (item.credential!=='second' || item.target===b)));
    assert.equal((await ipc({action:'state'})).tasks.length,0);
    console.log('PASS model credential isolation',{requests:observations.length,crossTarget:0,redirected:0});
  }finally{
    for(const s of servers){s.close();s.closeAllConnections();}
  }
}
async function importedMaterial(){
  const file=path.join(root,'synthetic.md');
  await writeFile(file,[
    '## 个人信息','- 中文姓名：虚构样本','- 个人简介：合成测试','- 最高学历：硕士','- 学校名称：示例学校',
    '- 手机：00000000001','- 证件照附件：not-declared.png',
    '## 附件与外链资料','- 作品集链接：https://example.test/portfolio','- GitHub：https://example.test/repository',
    '- 技术博客：file:///invalid','## 求职目标信息','- 意向城市：杭州','## 项目经历','### 项目一','- 项目名称：合成项目',
    '- 项目描述：','  第一段说明。','','  第二段说明。','- 角色：测试开发','### 项目二','- 项目名称：另一个项目',
    '- 项目描述：用 vector<int> 处理数据，吞吐量 > 100，延迟 < 20 ms。','- 额外说明：<可选；没有时删除本行>',
    '## 自定义补充区','- 字段名称：预计获取双证时间','- 字段值：2028-09',
    '- 字段名称：模型训练框架','- 字段值：测试框架','- 字段名称：资料真实性声明','- 字段值：是',
    '- 字段名称：简历附件','- 字段值：not-declared.pdf','- 字段名称：<其他>','- 字段值：不会被导入',
    '## 投递默认值与授权','- 字段值：不要导入','- 额外政策：同意'
  ].join('\n'),'utf8');
  const data={values:await helperRequest({action:'import',slot:0,file})};
  assert.deepEqual([data.values.name,data.values.summary,data.values.degree,data.values.school],
    ['虚构样本','合成测试','硕士','示例学校']);
  assert.equal(data.values.city,'杭州');
  assert.equal(data.values.phone,'00000000001');
  assert.equal(data.values.photo,undefined);
  assert.equal(data.values['label:作品集链接'],'https://example.test/portfolio');
  assert.equal(data.values['label:GitHub'],'https://example.test/repository');
  assert.equal(data.values['label:技术博客'],undefined);
  assert.equal(data.values['label:项目经历[1].项目描述'],'第一段说明。\n\n第二段说明。');
  assert.equal(data.values['label:项目经历[1].角色'],'测试开发');
  assert.equal(data.values['label:项目经历[2].项目名称'],'另一个项目');
  assert.equal(data.values['label:项目经历[2].项目描述'],'用 vector<int> 处理数据，吞吐量 > 100，延迟 < 20 ms。');
  assert.equal(data.values['label:项目经历[2].额外说明'],undefined);
  assert.equal(data.values['label:预计获取双证时间'],'2028-09');
  assert.equal(data.values['label:模型训练框架'],'测试框架');
  for(const key of ['resume','label:资料真实性声明','label:额外政策','label:字段名称','label:字段值','label:<其他>'])
    assert.ok(!Object.hasOwn(data.values,key));
  console.log('PASS structured material import, operators, extra facts and declaration isolation');
}
try{
  if(resumeImport){
    ({app,ui}=await connect(userData,'index.html'));
    const {checkResumeImport}=await import('./resume-desktop.mjs');
    await checkResumeImport({root,ui,helperRequest,reloadWorkbench,screenshot,until,
      office:process.argv.includes('--office-samples'),step:name=>{phase=name;}});
  }else if(existing){
    app=await connect(userData);ui=await find(app,'index.html');
    const {checkExistingChrome}=await import('./existing-chrome.mjs');
    await checkExistingChrome({root,ui,helperRequest,reloadWorkbench,server,form,loginPage,until,wait,servePage,screenshot,
      browser:async folder=>previousBrowser=await openChrome(folder,{headless:true}),
      hold(){holdRequest=true;releaseReply=undefined;},
      pending:()=>!!releaseReply,release:()=>releaseReply(),step:name=>{phase=name;}});
  }else if(workspace){
    previousBrowser=await openChrome(chromeRoot,{headless:true});
    ({app,ui}=await connect(userData,'index.html'));
    const {checkWorkspace}=await import('./workspace.mjs');
    await withTestModels(()=>checkWorkspace({root,ui,browser:previousBrowser,servePage,listing,reloadWorkbench,until,screenshot,
      step:name=>{phase=name;},
      hold(){holdRequest=true;releaseReply=undefined;},
      pending:()=>!!releaseReply,release:()=>releaseReply(),
      async restart(){
        await ui.evaluate(()=>setTimeout(()=>window.close(),0));
        await until(async()=>processHandle.exitCode!==null);
        app.close();
        processHandle=startDesktop();
        ({app,ui}=await connect(userData,'index.html'));
        await ui.waitFor(()=>window.desk && document.getElementById('profileName')?.dataset.loaded==='true' &&
          !document.querySelector('main').inert);
        return ui;
      }
    }));
  }else if(workbench){
    previousBrowser=await openChrome(chromeRoot,{headless:true});
    ({app,ui}=await connect(userData,'index.html'));
    await withTestModels(()=>checkWorkbench({ui,browser:previousBrowser,servePage,listing,reloadWorkbench,until,screenshot}));
  }else if(keyGuards){
    app=await connect(userData);ui=await find(app,'index.html');
    await checkKeyGuards();
  }else if(campus){
    await importedMaterial();
    if(reuse)previousBrowser=await openChrome(chromeRoot,{headless:!focus});
    app=await connect(userData);ui=await find(app,'index.html');
    const {checkCampusDesktop}=await import('./campus-desktop.mjs');
    await checkCampusDesktop({ui,app,focus,noForeground,liveGPT,reuse,wait,until,owner,withTestModels,
      screenshot,reloadWorkbench,connectBrowser:async()=>chrome=await connect(chromeRoot)});
  }else{
  await importedMaterial();
  if(reuse){
    previousBrowser=await openChrome(chromeRoot,{headless:!focus});
    previousPage=await previousBrowser.tab('about:blank');
    await servePage(previousBrowser.cdp,previousPage,firstURL,loginPage);
    await previousPage.evaluate(()=>{window.recoveredMarker='prior browser';});
  }
  app=await connect(userData);ui=await find(app,'index.html');
  await ui.waitFor(()=>window.desk && document.getElementById('profileName')?.dataset.loaded==='true' && !document.querySelector('main').inert);
  await screenshot('welcome.png',984,692);
  // Existing users save their configuration without triggering the empty-profile check.
  await helperRequest({action:'save',slot:1,values:{name:'虚构样本1'}});
  await ui.evaluate(()=>document.getElementById('navModel').click());
  await ui.waitFor(()=>document.getElementById('endpoint').value.includes('api.openai.com'));
  await screenshot('models.png',984,692);
  assert.equal(await ui.evaluate(()=>document.getElementById('modelKey').value),'');
  const ipc=payload=>{
    phase=payload.action;
    return ui.evaluate(p=>window.desk.request(p),payload);
  };
  assert.equal((await ipc({action:'models'})).hasKey,false);
  const cfg={provider:'custom',endpoint:'http://127.0.0.1:'+server.address().port+'/model',model:'synthetic',key:'synthetic-token'};
  cfg.keyTarget={provider:cfg.provider,endpoint:cfg.endpoint};
  for(const format of ['openai','anthropic'])assert.equal(await ipc({...cfg,format,action:'testModel'}),true);
  await ui.evaluate(()=>{
    const provider=document.querySelector('#provider');provider.value='custom';provider.dispatchEvent(new Event('change'));
  });
  await ui.waitFor(()=>!document.querySelector('main').inert && document.querySelector('#endpoint').value==='');
  await ui.evaluate(config=>{
    document.getElementById('endpoint').value=config.endpoint;document.getElementById('modelName').value=config.model;
    document.getElementById('endpoint').dispatchEvent(new Event('input',{bubbles:true}));
    document.getElementById('format').value='anthropic';document.getElementById('modelKey').value=config.key;
    document.getElementById('modelKey').dispatchEvent(new Event('input',{bubbles:true}));
    document.getElementById('testModel').click();
  },cfg);
  await ui.waitFor(()=>document.querySelector('#message').textContent.includes('模型连接成功') && !document.querySelector('main').inert);
  assert.equal(await ui.evaluate(()=>document.getElementById('saveModel').textContent),'保存并使用');
  await ui.evaluate(()=>document.querySelector('#saveModel').click());
  await ui.waitFor(()=>!document.querySelector('#modelNext').hidden && !document.querySelector('main').inert);
  assert.equal(await ui.evaluate(()=>document.querySelector('#modelKey').value),'');
  assert.equal((await ipc({action:'models'})).hasKey,true);
  assert.ok(!(await readFile(path.join(root,'CareerDesk','models.bin'))).includes(Buffer.from(cfg.key)));
  const narrative='负责搭建离线检索评测方案，整理数据质量问题，并与团队共同设计可复现的实验。\n第二阶段实现增量导入、异常诊断和回归测试。';
  const sample={name:'林清禾',phone:'00000000001',email:['demo','example.test'].join('@'),
    'label:项目经历[1].项目名称':'知识库检索评测',
    'label:项目经历[1].角色':'后端工程实习生',
    'label:项目经历[1].项目描述':narrative};
  await ipc({action:'save',slot:0,values:sample});
  await reloadWorkbench();
  await ui.waitFor(()=>document.querySelector('#profileName')?.textContent==='6 个已录入字段');
  await ui.evaluate(()=>document.getElementById('navProfile').click());
  assert.equal(await ui.evaluate(()=>document.querySelector('#fields label input[type=tel]').value),sample.phone);
  assert.equal(await ui.evaluate(()=>document.querySelector('.truthOption').closest('section').querySelector('h2').textContent),'基本信息');
  assert.ok(await ui.evaluate(()=>document.querySelector('.truthOption input').checkVisibility() && !document.querySelector('.truthOption input').checked));
  await ui.evaluate(()=>{document.querySelector('.truthOption input').click();document.getElementById('save').click();});
  await until(async()=> (await ipc({action:'load',slot:0}))['label:资料真实性声明']==='同意');
  await ui.waitFor(()=>!document.querySelector('main').inert);
  await ui.evaluate(()=>document.querySelector('.truthOption input').click());
  phase='project editor';
  await ui.evaluate(()=>[...document.querySelectorAll('#profileCategories button')].find(b=>b.textContent==='项目与成果').click());
  assert.equal(await ui.evaluate(()=>[...document.querySelectorAll('.recordEditor textarea')].find(t=>t.parentElement.textContent.includes('项目描述')).value),narrative);
  await screenshot('profile-default.png',984,692);
  await screenshot('profile-760.png',760,760);
  await ui.evaluate(text=>{
    const panel=document.querySelector('#fields .profilePanel:not([hidden])');
    const add=[...panel.querySelectorAll('button')].find(b=>b.textContent.includes('添加项目经历'));
    add.click();
    const records=panel.querySelectorAll('fieldset');
    const newest=records[1];
    newest.querySelector('input').value='测试工具项目';
    const owner=[...records[0].querySelectorAll('textarea')].find(t=>t.parentElement.textContent.includes('项目描述'));
    owner.value=text;
    if(/切换长短文本|移除|添加字段/u.test(panel.textContent))throw Error('资料页仍有字段级增删或切换按钮。');
    newest.querySelector('input[inputmode="url"]').value='https://example.test/project';
    document.getElementById('save').click();
  },narrative+'\n已补充项目复盘。');
  await ui.waitFor(()=>!document.getElementById('profileNext').hidden && !document.querySelector('main').inert);
  assert.ok(!(await readFile(path.join(root,'CareerDesk','profile-0.bin'))).includes(Buffer.from(narrative)));
  const edited=await ipc({action:'load',slot:0});
  assert.equal(edited['label:资料真实性声明'],undefined);
  assert.equal(edited['label:项目经历[1].项目描述'],narrative+'\n已补充项目复盘。');
  assert.equal(edited['label:项目经历[2].项目名称'],'测试工具项目');
  assert.equal(edited['label:项目经历[2].项目链接'],'https://example.test/project');
  const storedProfile=path.join(root,'CareerDesk','profile-0.bin');
  const backup=storedProfile+'.test-backup';
  await rename(storedProfile,backup);
  try{
    await mkdir(storedProfile);
    await ui.evaluate(()=>{
      const visible=document.querySelector('.profilePanel:not([hidden]) .recordEditor textarea');
      visible.value+='\n尚未保存的修改';
      document.getElementById('save').click();
    });
    await ui.waitFor(()=>document.getElementById('profileStatus').textContent.includes('无法读写本机资料'));
    assert.match(await ui.evaluate(()=>document.querySelector('.profilePanel:not([hidden]) .recordEditor textarea').value),/尚未保存的修改$/u);
  }finally{
    await rmdir(storedProfile);
    await rename(backup,storedProfile);
  }
  await reloadWorkbench();
  await ui.waitFor(()=>document.querySelector('#profileName')?.textContent==='8 个已录入字段');
  const jobs=[];
  const pages=[];
  for(const index of [0,1]){
    const url='https://careerdesk-fixture.invalid/jobs/'+(index+1),values={name:'虚构样本'+index};
    if(index===0)Object.assign(values,{
      'label:合成字段':'岗位调剂',
      'label:教育经历[1].开始时间':'2019-09',
      'label:教育经历[2].开始时间':'2023-09',
      ...(reuse?{photo:missingPhoto}:{}),
    });
    const task=await ipc({action:'open',url,slot:index,values});jobs.push(task);
    chrome??=await connect(chromeRoot);
    const page=await find(chrome,'/jobs/'+(index+1));
    pages.push(page);
    if(reuse && index===0){
      assert.equal(page.targetId,previousPage.targetId);
      assert.equal(await page.evaluate(()=>window.recoveredMarker),'prior browser');
    }else await servePage(chrome,page,url,index===0?loginPage:form);
    await until(async()=>{
      const state=(await ipc({action:'state'})).tasks.find(t=>t.id===task.id);
      if(['stopped','review','needs_review'].includes(state.progress.status))await ipc({action:'retry',slot:index,taskId:task.id,values});
      return index===0?state.progress.status==='login_required':
        (await page.evaluate(()=>document.querySelector('input')?.value))===values.name;
    });
    assert.ok(!await page.evaluate(()=>window.sent));
  }
  assert.equal(temporaryLimit,1);
  assert.equal((await ipc({action:'state'})).tasks[0].progress.status,'login_required');
  assert.equal(await pages[0].evaluate(()=>document.querySelector('input').value),'');
  await reloadWorkbench();
  await ui.waitFor(()=>document.querySelectorAll('.taskRow').length===2 && !document.querySelector('main').inert);
  await clickTask(ui);
  await ui.waitFor(()=>!document.getElementById('confirmLogin').hidden);
  phase='login reminder';
  await screenshot('login.png',984,692);
  assert.equal(await ui.evaluate(()=>document.getElementById('stats').hidden),true);
  assert.ok(await ui.evaluate(()=>document.querySelector('#confirmLogin').getBoundingClientRect().bottom<=innerHeight));
  const reminder=await find(app,'login.html');
  await reminder.waitFor(()=>document.getElementById('loginTarget')?.textContent.includes('标签页'));
  assert.ok(await reminder.evaluate(()=>!window.desk.request && !window.desk.supplementAttachment));
  assert.ok(await ui.evaluate(()=>!window.desk.reminder));
  assert.ok(await reminder.evaluate(()=>document.getElementById('loginLater').getBoundingClientRect().bottom<=innerHeight));
  if(evidence){
    const popup=await reminder.cdp('Page.captureScreenshot',{format:'png'});
    await writeFile(path.join(evidence,'reminder.png'),Buffer.from(popup.data,'base64'));
  }
  if(focus)await testFocus(pages,reminder);
  await ui.evaluate(()=>document.getElementById('newTask').click());
  await ui.waitFor(()=>!document.getElementById('newApplication').hidden);
  await ui.evaluate(()=>{
    document.querySelector('#url').value='https://careerdesk-fixture.invalid/jobs/new';
  });
  await clickTask(ui,2);
  await ui.waitFor(()=>document.querySelector('#runPanel')?.dataset.task==='2' && document.querySelector('#taskTitle')?.textContent==='平台研发工程师' && !document.querySelector('#retry').hidden);
  await ui.evaluate(()=>document.getElementById('newTask').click());
  await ui.waitFor(()=>!document.getElementById('newApplication').hidden);
  assert.equal(await ui.evaluate(()=>document.querySelector('#url').value),'https://careerdesk-fixture.invalid/jobs/new');
  await clickTask(ui,2);
  await ui.waitFor(()=>!document.querySelector('#retry').hidden && !document.querySelector('main').inert);
  await pages[1].evaluate(()=>{document.querySelector('input').value='';});
  holdRequest=true;
  await ui.evaluate(()=>document.getElementById('retry').click());
  await until(async()=>Boolean(releaseReply));
  phase='pause';
  await ui.waitFor(()=>!document.querySelector('#pause').hidden && !document.querySelector('main').inert);
  await ui.evaluate(()=>document.getElementById('pause').click());
  await ui.waitFor(()=>document.getElementById('stage').textContent==='已暂停填写');
  assert.ok(await ui.evaluate(()=>document.getElementById('taskReview').hidden),
    'An interrupted scan must not turn the remaining form into a checklist');
  releaseReply();await wait(500);
  assert.equal((await ipc({action:'state'})).tasks[0].progress.status,'login_required');
  assert.equal(await pages[1].evaluate(()=>document.querySelector('input').value),'');
  await screenshot('paused.png',984,692);
  await ui.evaluate(()=>document.getElementById('retry').click());
  await until(async()=>(await ipc({action:'state'})).tasks[1].progress.status==='review');
  assert.equal(await pages[1].evaluate(()=>document.querySelector('input').value),'虚构样本1');
  await clickTask(ui);
  await ui.waitFor(()=>!document.querySelector('#confirmLogin').hidden);
  await ui.evaluate(()=>{
    const stage=document.getElementById('stage');
    window.loginStages=[];
    new MutationObserver(records=>{
      for(const record of records)for(const node of record.addedNodes)window.loginStages.push(node.textContent);
    }).observe(stage,{childList:true});
    document.getElementById('confirmLogin').click();
  });
  await ui.waitFor(()=>window.loginStages.includes('正在检查登录状态'));
  await ui.waitFor(()=>document.getElementById('stage').textContent==='请在 Chrome 登录');
  throttle=true;
  await pages[0].evaluate(()=>document.getElementById('sign-in').click());
  await ui.evaluate(()=>document.getElementById('confirmLogin').click());
  await until(async()=>(await ipc({action:'state'})).tasks[0].progress.code==='MODEL_RATE_LIMIT');
  assert.equal(await pages[0].evaluate(()=>document.querySelector('input').value),'');
  await ipc({...cfg,format:'openai',action:'saveModel'});
  await ui.waitFor(()=>!document.getElementById('retry').hidden);
  await ui.evaluate(()=>document.getElementById('retry').click());
  await until(async()=>(await pages[0].evaluate(()=>document.querySelector('input')?.value))==='虚构样本0');
  await ui.waitFor(()=>!document.getElementById('supplements').hidden && document.querySelectorAll('#supplements select').length===3 &&
    document.querySelector('#supplements input[type=file]'));
  const attachmentTask=(await ipc({action:'state'})).tasks[0];
  assert.deepEqual(attachmentTask.progress.browserReview,[]);
  assert.deepEqual(attachmentTask.progress.job,{company:'青禾智能',position:'智能体工程师（校招）'});
  assert.equal(await ui.evaluate(()=>document.querySelector('#taskList strong').textContent),'智能体工程师（校招）');
  assert.equal(await ui.evaluate(()=>document.querySelector('#taskList small').textContent),'青禾智能 · 简历 A');
  assert.equal(await ui.evaluate(()=>document.querySelector('#monitorCount').textContent),'2 份');
  assert.equal(await ui.evaluate(()=>document.querySelector('#stage').textContent),'还有 6 项需要处理');
  assert.equal(await ui.evaluate(()=>document.querySelector('#browserReview').hidden),true);
  assert.equal(await ui.evaluate(()=>document.querySelector('#activity').open),true);
  assert.equal(attachmentTask.progress.supplements.filter(item=>item.type==='month').length,1);
  await screenshot('monitor.png',984,692);
  await screenshot('monitor-760.png',760,640);
  assert.equal(await ui.evaluate(()=>document.querySelector('#checklist').textContent),'仅用于这个标签页，不修改资料库。');
  await ui.evaluate(()=>document.getElementById('jumpSupplement').click());
  assert.equal(await ui.evaluate(()=>document.activeElement===document.querySelector('#supplements textarea')),true);
  assert.deepEqual(attachmentTask.progress.attachments.map(({key,missing})=>({key,missing})),[{key:'photo',missing:reuse}]);
  await assert.rejects(ipc({action:'retry',taskId:attachmentTask.id,slot:0,values:{...attachmentTask.values,photo:photoFile}}),/文件选择控件/u);
  await assert.rejects(ui.evaluate(task=>window.desk.supplementAttachment(task,0,'photo',new File(['test'],'fake.png')),
    attachmentTask.id),/可读文件|通信失败/u);
  const {root:rendererDocument}=await ui.cdp('DOM.getDocument');
  const picker=await ui.cdp('DOM.querySelector',{nodeId:rendererDocument.nodeId,selector:'#supplements input[type=file]'});
  await ui.cdp('DOM.setFileInputFiles',{nodeId:picker.nodeId,files:[photoFile]});
  await ui.waitFor(()=>document.querySelector('#supplements')?.textContent.includes('已选择 synthetic-photo.png'));
  assert.equal(await pages[0].evaluate(()=>document.querySelector('select').value),'');
  assert.deepEqual(await pages[0].evaluate(()=>[...document.querySelectorAll('[id^=rank-][role=combobox]')].map(input=>input.value)),['','']);
  const explanation='合成资料的两段说明。\n第二段提供补充。';
  await ui.evaluate(text=>{
    const input=document.querySelector('#supplements textarea');
    input.value=text;
    input.dispatchEvent(new Event('input',{bubbles:true}));
    const month=document.querySelector('#supplements input[type=month]');
    if(!month || document.querySelectorAll('#supplements input[type=month]').length!==1)throw Error('Missing month supplement');
    month.value='2028-09';
    month.dispatchEvent(new Event('input',{bubbles:true}));
    const replies={'是否接受岗位调剂':'否','教育经历 1 · 成绩分位':'前 10%','教育经历 2 · 成绩分位':'30%～50%'};
    for(const label of document.querySelectorAll('#supplements label')){
      const select=label.querySelector('select');
      if(!select)continue;
      select.value=replies[label.firstChild.textContent];
      if(!select.value || select.options.length!==3)throw Error('Missing supplemental choice');
      select.dispatchEvent(new Event('change',{bubbles:true}));
    }
    document.getElementById('applySupplements').click();
  },explanation);
  await until(async()=>(await pages[0].evaluate(()=>document.querySelector('textarea').value))===explanation);
  await until(async()=>(await pages[0].evaluate(()=>document.querySelector('select').value))==='否');
  await until(async()=>(await pages[0].evaluate(()=>document.getElementById('rank-1').value))==='前 10%');
  await until(async()=>(await pages[0].evaluate(()=>document.getElementById('rank-2').value))==='30%～50%');
  await until(async()=>(await pages[0].evaluate(()=>document.getElementById('photo-status').textContent))==='上传成功');
  assert.equal(await pages[0].evaluate(()=>document.getElementById('photo-name').textContent),'synthetic-photo.png');
  await until(async()=>(await ipc({action:'state'})).tasks[0].progress.status==='review');
  const firstTask=(await ipc({action:'state'})).tasks[0];
  assert.equal(firstTask.values['label:教育经历[2].成绩分位'],'前 10%');
  assert.equal(firstTask.values['label:预计获取双证时间'],'2028-09');
  assert.deepEqual(await pages[0].evaluate(()=>[...document.querySelectorAll('select[aria-label]')].map(field=>field.value)),['2028','09']);
  assert.equal((await ipc({action:'load',slot:0}))['label:预计获取双证时间'],undefined);
  assert.equal(firstTask.values['label:教育经历[1].成绩分位'],'30%～50%');
  assert.equal((await ipc({action:'load',slot:0}))['label:到岗安排说明'],undefined);
  assert.equal((await ipc({action:'load',slot:0}))['label:是否接受岗位调剂'],undefined);
  assert.equal((await ipc({action:'load',slot:0}))['label:教育经历[1].成绩分位'],undefined);
  assert.equal((await ipc({action:'load',slot:0})).photo,reuse?missingPhoto:undefined);
  assert.ok(!await pages[0].evaluate(()=>window.sent));
  await clickTask(ui,2);
  await ui.evaluate(()=>document.querySelector('#navProfile').click());
  assert.equal(await ui.evaluate(()=>document.querySelector('#slot').value),'0');
  assert.equal(await ui.evaluate(()=>document.querySelector('#profileScope').hidden),false);
  assert.equal(await ui.evaluate(()=>document.querySelector('#fields .profilePanel input').value),'虚构样本0');
  await ui.evaluate(()=>document.querySelector('#navApply').click());
  await ipc({action:'end',taskId:jobs[1].id,slot:1});
  await until(async()=>(await ipc({action:'state'})).tasks[1].progress.status==='ended');
  assert.equal(await pages[1].evaluate(()=>document.querySelector('input').value),'虚构样本1');
  const first=await find(chrome,'/jobs/1');
  assert.equal(await first.evaluate(()=>document.querySelector('input').value),'虚构样本0');
  await first.evaluate(()=>{window.draftMarker='same draft';});
  const oldProcess=processHandle;
  await ui.evaluate(()=>setTimeout(()=>window.close(),0));
  await until(async()=>oldProcess.exitCode!==null);
  app.close();
  assert.equal(await first.evaluate(()=>window.draftMarker),'same draft');
  assert.equal(await first.evaluate(()=>document.querySelector('textarea').value),explanation);
  processHandle=startDesktop();
  phase='restart workbench';
  ({app,ui}=await connect(userData,'index.html'));
  await ui.waitFor(()=>window.desk && !document.querySelector('main').inert);
  const savedProfile=await ipc({action:'load',slot:0});
  const resumed=await ipc({action:'open',url:firstURL,slot:0,values:savedProfile});
  await until(async()=>['review','needs_review'].includes((await ipc({action:'state'})).tasks.find(task=>task.id===resumed.id)?.progress.status));
  assert.equal((await find(chrome,'/jobs/1')).targetId,first.targetId);
  assert.equal(await first.evaluate(()=>window.draftMarker),'same draft');
  assert.equal(await first.evaluate(()=>document.querySelector('textarea').value),explanation);
  assert.equal(await first.evaluate(()=>document.getElementById('photo-name').textContent),'synthetic-photo.png');
  assert.equal((await ipc({action:'load',slot:0}))['label:到岗安排说明'],undefined);
  assert.equal((await ipc({action:'load',slot:0})).photo,reuse?missingPhoto:undefined);
  assert.ok(!await first.evaluate(()=>window.sent));
  const otherProfile=await ipc({action:'load',slot:1});
  const other=await ipc({action:'open',url:jobs[1].url,slot:1,values:otherProfile});
  const taskState=async id=>(await ipc({action:'state'})).tasks.find(task=>task.id===id).progress;
  await until(async()=>(await taskState(other.id)).status==='review');
  await first.close();
  await until(async()=>(await taskState(resumed.id)).code==='TAB_CLOSED');
  await assert.rejects(ipc({action:'focus',taskId:resumed.id,slot:0}),/标签页已关闭/u);
  assert.equal((await taskState(other.id)).status,'review');
  assert.equal(await pages[1].evaluate(()=>document.querySelector('input').value),'虚构样本1');
  await reloadWorkbench();
  await ui.waitFor(()=>document.querySelectorAll('.taskRow').length===2 && !document.querySelector('main').inert);
  await clickTask(ui,resumed.id);
  await ui.waitFor(()=>!document.getElementById('retry').hidden && document.getElementById('retry').textContent==='重新打开并继续');
  await ui.evaluate(()=>document.getElementById('retry').click());
  const reopened=await find(chrome,'/jobs/1');
  assert.notEqual(reopened.targetId,first.targetId);
  await servePage(chrome,reopened,firstURL,form);
  async function confirmReopened(page){
    if((await taskState(resumed.id)).status==='stopped')await ipc({action:'retry',taskId:resumed.id,slot:0,values:savedProfile});
    await until(async()=>(await page.evaluate(()=>document.querySelector('input')?.value))==='虚构样本0');
    assert.ok(!await page.evaluate(()=>window.sent));
  }
  await confirmReopened(reopened);
  phase='recover independent Chrome after process exit';
  await chrome.send('Browser.close').catch(()=>{});chrome.close();
  await until(async()=>(await taskState(resumed.id)).code==='CHROME_DISCONNECTED' && (await taskState(other.id)).code==='CHROME_DISCONNECTED');
  await ipc({action:'retry',taskId:resumed.id,slot:0,values:savedProfile});
  try{chrome=await connect(chromeRoot);}
  catch(error){
    const {status,code}=await taskState(resumed.id);
    console.error('Chrome reconnect failed',{status,code});
    throw error;
  }
  const replacement=await find(chrome,'/jobs/1');
  assert.notEqual(replacement.targetId,reopened.targetId);
  await servePage(chrome,replacement,firstURL,form);
  await confirmReopened(replacement);
  assert.equal((await taskState(other.id)).code,'CHROME_DISCONNECTED');
  assert.equal((await chrome.send('Target.getTargets')).targetInfos.some(tab=>tab.url===jobs[1].url),false);
  if(complex)await concurrentApplications(ipc);
  console.log('PASS: packaged UI, encrypted config, login continuation, task-only supplemental facts and photo, model recovery, parallel tasks, restart and browser recovery, zero final submissions.',{...calls,reuse});
  }
}catch(error){console.error('Workspace state',phase,calls,await ui?.evaluate(()=>({title:document.title,message:document.querySelector('#message')?.textContent,stage:document.querySelector('#stage')?.textContent,profile:document.querySelector('#profileStatus')?.textContent})).catch(()=>null));throw error;}finally{
  observer?.child.stdin.end();
  if(ui && processHandle.exitCode===null){
    await ui.evaluate(()=>setTimeout(()=>window.close(),0)).catch(()=>{});
    await until(async()=>processHandle.exitCode!==null,50).catch(()=>{});
  }
  app?.close();
  if(chrome){await chrome.send('Browser.close').catch(()=>{});chrome.close();}
  if(processHandle.exitCode===null)processHandle.kill();server.close();server.closeAllConnections();
  await previousBrowser?.close();
}
