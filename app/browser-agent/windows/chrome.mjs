import { spawn } from 'node:child_process';
import { access, mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { CDP, Page } from '@browser_use/pi';

export const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export async function openChrome(folder,{headless=false}={}){
  let executable;
  for(const root of [process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA].filter(Boolean)){
    const candidate=path.join(root,'Google/Chrome/Application/chrome.exe');
    if(await access(candidate).then(()=>true,()=>false)){executable=candidate;break;}
  }
  if(!executable)throw Error('CHROME_MISSING');
  await mkdir(folder,{recursive:true});
  const marker=path.join(folder,'DevToolsActivePort');
  const previous=await stat(marker).then(s=>s.mtimeMs,()=>0);
  const child=spawn(executable,['--user-data-dir='+folder,'--remote-debugging-address=127.0.0.1','--remote-debugging-port=0',
    '--no-first-run','--no-default-browser-check','--start-maximized',...(headless?['--headless=new']:[]),'about:blank'],
    {stdio:'ignore',windowsHide:headless});
  let failure=false;child.on('error',()=>{failure=true;});
  for(let attempt=0;attempt<200;attempt++){
    if(failure || child.exitCode!==null)throw Error('CHROME_IN_USE');
    try{
      if((await stat(marker)).mtimeMs===previous){await wait(100);continue;}
      const [port,route]=(await readFile(marker,'utf8')).trim().split(/\r?\n/);
      if(!/^\d+$/.test(port) || !route.startsWith('/devtools/browser/'))throw Error();
      const endpoint='ws://127.0.0.1:'+port+route;
      const cdp=await CDP.connect(endpoint);
      const entrySessions=new Set();
      cdp.observeEvent=(method,params,sessionId)=>{
        if(method!=='Fetch.requestPaused' || !entrySessions.has(sessionId))return;
        const allowed=['GET','HEAD','OPTIONS'].includes(params.request.method);
        const args={requestId:params.requestId};
        if(!allowed)args.errorReason='BlockedByClient';
        void cdp.send(allowed?'Fetch.continueRequest':'Fetch.failRequest',args,sessionId).catch(()=>{});
      };
      return {cdp,endpoint,child,async protectEntry(page){
        entrySessions.add(page.sessionId);
        try{await page.cdp('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});}
        catch(error){entrySessions.delete(page.sessionId);throw error;}
        return async()=>{try{await page.cdp('Fetch.disable');}finally{entrySessions.delete(page.sessionId);}};
      },async tab(url){
        const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'});
        const page=await Page.attach(cdp,targetId);
        await page.cdp('Page.navigate',{url});return page;
      },async close(){await cdp.send('Browser.close').catch(()=>{});cdp.close();}};
    }catch{await wait(100);}
  }
  child.kill();throw Error('CHROME_START_FAILED');
}
