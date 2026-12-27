import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:net';
import path from 'node:path';
import { CDP, Page } from '@browser_use/pi';

export const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

// Chrome suspends rendering callbacks in background tabs. Give a lazy form a
// brief rendering opportunity after scrolling, without changing the user's
// selected tab. Never use emulated focus as confirmation of a window switch.
const foregroundChecks=new WeakSet();
export async function renderBackgroundPage(page,{lazyForm=false}={}){
  // A shared tab must keep its real visibility and focus, including during scrolling.
  if(page.sharedTab)return;
  if(foregroundChecks.has(page) || !await page.evaluate(()=>document.hidden))return;
  let timer;
  try{
    if(foregroundChecks.has(page))return;
    await page.cdp('Emulation.setFocusEmulationEnabled',{enabled:true});
    // IntersectionObserver can schedule a debounced render on a later frame.
    // Keep the tab rendering through that turn, including on minimized windows.
    // Menu scrolling only needs the immediate virtual-list redraw.
    if(lazyForm)await wait(600);
    await Promise.race([
      page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))),
      new Promise(resolve=>{timer=setTimeout(resolve,lazyForm?2500:450);}),
    ]);
    await wait(100);
  }finally{
    clearTimeout(timer);
    await page.cdp('Emulation.setFocusEmulationEnabled',{enabled:false}).catch(()=>{});
  }
}

// Window activation and selecting a tab are distinct operations on Windows.
// Work only with the CDP target previously attached to this task.
export async function focusChromePage(page){
  foregroundChecks.add(page);
  try{
    await page.cdp('Emulation.setFocusEmulationEnabled',{enabled:false}).catch(()=>{});
    return await activateWindow(page);
  }finally{foregroundChecks.delete(page);}
}
async function activateWindow(page){
  const browser=page.connection,targetId=page.targetId;
  const current=()=>browser.send('Browser.getWindowForTarget',{targetId});
  const {windowId,bounds}=await current();
  if(bounds.windowState==='minimized'){
    await browser.send('Browser.setWindowBounds',{windowId,bounds:{windowState:'normal'}});
    for(let i=0;i<12;i++){
      if((await current()).bounds.windowState!=='minimized')break;
      await wait(60);
    }
  }
  await browser.send('Target.activateTarget',{targetId});
  await page.cdp('Page.bringToFront');
  const info=await browser.send('SystemInfo.getProcessInfo').catch(()=>null);
  const pid=info?.processInfo?.find(item=>item.type==='browser')?.id;
  let consecutive=0;
  for(let i=0;i<9;i++){
    const active=await page.evaluate(()=>document.visibilityState==='visible' && document.hasFocus());
    consecutive=active?consecutive+1:0;
    if(consecutive>=3 && (await current()).bounds.windowState!=='minimized')return {ok:true,pid};
    await wait(65);
  }
  return {ok:false,code:'WINDOW_IN_BACKGROUND',pid};
}
export function reserveWriter(scope,code='CHROME_IN_USE'){
  const profileId=createHash('sha256').update(scope).digest('hex');
  const listener=createServer(socket=>socket.destroy());
  return new Promise((resolve,reject)=>{
    listener.once('error',()=>reject(Error(code)));
    listener.listen('\\\\.\\pipe\\CareerDesk-'+profileId,()=>resolve(()=>new Promise(done=>listener.close(done))));
  });
}

export async function browserEndpoint(marker){
  const [port,route,...extra]=(await readFile(marker,'utf8')).trim().split(/\r?\n/);
  if(extra.length || !/^[1-9]\d{0,4}$/.test(port) || Number(port)>65535 ||
    !/^\/devtools\/browser(?:\/[\w-]+)?$/.test(route))throw Error('CHROME_ENDPOINT');
  return 'ws://127.0.0.1:'+port+route;
}

function browserHost(cdp,endpoint,child,release,preserveBrowser=false){
  const entrySessions=new Map();
  let listingTargets;
  function targets(){
    listingTargets??=cdp.send('Target.getTargets').then(({targetInfos})=>targetInfos).finally(()=>{listingTargets=null;});
    return listingTargets;
  }
  cdp.observeEvent=(method,params,sessionId)=>{
    if(method!=='Fetch.requestPaused' || !entrySessions.has(sessionId))return;
    const allowed=!entrySessions.get(sessionId) && ['GET','HEAD','OPTIONS'].includes(params.request.method);
    const args={requestId:params.requestId};
    if(!allowed)args.errorReason='BlockedByClient';
    void cdp.send(allowed?'Fetch.continueRequest':'Fetch.failRequest',args,sessionId).catch(()=>{});
  };
  return {cdp,endpoint,child,targets,async protectEntry(page,{inDocument=false}={}){
    entrySessions.set(page.sessionId,inDocument);
    try{await page.cdp('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});}
    catch(error){entrySessions.delete(page.sessionId);throw error;}
    return async()=>{try{await page.cdp('Fetch.disable');}finally{entrySessions.delete(page.sessionId);}};
  },async tab(url,onAttached){
    if(!child || preserveBrowser){
      const matches=(await targets()).filter(tab=>tab.type==='page' && tab.url===url);
      if(matches.length>1)throw Error('MULTIPLE_MATCHING_TABS');
      if(matches.length===1){
        const page=await Page.attach(cdp,matches[0].targetId);
        onAttached?.(page,true);
        return page;
      }
    }
    const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'});
    const page=await Page.attach(cdp,targetId);
    onAttached?.(page,false);
    const response=await page.cdp('Page.navigate',{url});
    if(response.errorText)throw Error('PAGE_LOAD_FAILED');
    return page;
  },async close(){
    try{if(child && !preserveBrowser)await cdp.send('Browser.close').catch(()=>{});}
    finally{cdp.close();await release();}
  }};
}

export async function openChrome(folder,{headless=false,reuse=false}={}){
  let executable;
  for(const root of [process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA].filter(Boolean)){
    const candidate=path.join(root,'Google/Chrome/Application/chrome.exe');
    if(await access(candidate).then(()=>true,()=>false)){executable=candidate;break;}
  }
  if(!executable)throw Error('CHROME_MISSING');
  await mkdir(folder,{recursive:true});
  const release=reuse?await reserveWriter(path.resolve(folder).toLowerCase()):()=>{};
  const marker=path.join(folder,'DevToolsActivePort');
  try{
    if(reuse){
      const endpoint=await browserEndpoint(marker).catch(()=>null);
      if(endpoint){
        const cdp=await CDP.connect(endpoint).catch(()=>null);
        if(cdp)return browserHost(cdp,endpoint,null,release);
      }
    }
    const previous=await stat(marker).then(s=>s.mtimeMs,()=>0);
    const child=spawn(executable,['--user-data-dir='+folder,'--remote-debugging-address=127.0.0.1','--remote-debugging-port=0',
      '--no-first-run','--no-default-browser-check','--start-maximized',...(headless?['--headless=new']:[]),'about:blank'],
      {stdio:'ignore',windowsHide:headless,detached:reuse});
    let failure=false;child.on('error',()=>{failure=true;});
    const startupDeadline=Date.now()+25000;
    while(Date.now()<startupDeadline){
      if(failure || child.exitCode!==null)throw Error('CHROME_IN_USE');
      try{
        if((await stat(marker)).mtimeMs===previous){await wait(100);continue;}
        const endpoint=await browserEndpoint(marker);
        const cdp=await CDP.connect(endpoint);
        if(reuse)child.unref();
        return browserHost(cdp,endpoint,child,release,reuse);
      }catch{await wait(100);}
    }
    child.kill();throw Error('CHROME_START_FAILED');
  }catch(error){await release();throw error;}
}
