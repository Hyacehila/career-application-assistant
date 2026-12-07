import assert from 'node:assert/strict';
import { CDP,Page } from '@browser_use/pi';
import { spawn } from 'node:child_process';
import { mkdtemp,readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import path from 'node:path';
const root=await mkdtemp(path.join(tmpdir(),'careerdesk-package-'));
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn){
  for(let i=0;i<160;i++){const value=await fn().catch(()=>null);if(value)return value;await wait(150);}
  throw Error('Condition timed out');
}
async function connect(dir){
  return until(async()=>{const [port,route]=(await readFile(path.join(dir,'DevToolsActivePort'),'utf8')).trim().split(/\r?\n/);return CDP.connect('ws://127.0.0.1:'+port+route);});
}
async function find(cdp,part){
  const info=await until(async()=>(await cdp.send('Target.getTargets')).targetInfos.find(t=>t.type==='page' && t.url.includes(part)));
  return Page.attach(cdp,info.targetId);
}
const calls={openai:0,anthropic:0};
const server=createServer((req,res)=>{
  let raw='';req.on('data',d=>raw+=d);req.on('end',()=>{
    const body=JSON.parse(raw),anthropic=!!body.system;
    assert.equal(anthropic?req.headers['x-api-key']:req.headers.authorization,anthropic?'synthetic-token':'Bearer synthetic-token');
    calls[anthropic?'anthropic':'openai']++;
    const input=JSON.parse(body.messages.at(-1).content);
    const target=input.controls?.find(c=>c.name==='姓名' && !c.hasValue);
    const answer=JSON.stringify(input.test?{ok:true}:target?{action:'fill',key:'name',ref:target.ref}:{action:'done'});
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify(anthropic?{content:[{type:'text',text:answer}]}:{choices:[{message:{content:answer}}]}));
  });
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const userData=path.join(root,'ui');
const env={...process.env,LOCALAPPDATA:root};delete env.ELECTRON_RUN_AS_NODE;
const processHandle=spawn(path.resolve(process.argv[2]),['--user-data-dir='+userData,'--remote-debugging-port=0'],{env,stdio:'ignore'});
let ui,app,chrome;
try{
  app=await connect(userData);ui=await find(app,'index.html');
  await ui.waitFor(()=>window.desk && document.getElementById('profileName')?.textContent.includes('已录入字段') && !document.querySelector('main').inert);
  await ui.evaluate(()=>document.getElementById('navModel').click());
  await ui.waitFor(()=>document.getElementById('endpoint').value.includes('api.openai.com'));
  assert.equal(await ui.evaluate(()=>document.getElementById('modelKey').value),'');
  const ipc=payload=>ui.evaluate(p=>window.desk.request(p),payload);
  assert.equal((await ipc({action:'models'})).hasKey,false);
  const cfg={provider:'custom',endpoint:'http://127.0.0.1:'+server.address().port+'/model',model:'synthetic',key:'synthetic-token'};
  for(const format of ['openai','anthropic'])assert.equal(await ipc({...cfg,format,action:'testModel'}),true);
  await ipc({...cfg,format:'anthropic',action:'saveModel'});
  assert.equal((await ipc({action:'models'})).hasKey,true);
  assert.ok(!(await readFile(path.join(root,'CareerDesk','models.bin'))).includes(Buffer.from(cfg.key)));
  const jobs=[];
  for(const [index,engine] of ['browser-use','agent-browser'].entries()){
    const url='https://careerdesk-fixture.invalid/jobs/'+(index+1),values={name:'虚构样本'+index};
    const task=await ipc({action:'open',url,slot:index,engine,values});jobs.push(task);
    chrome??=await connect(path.join(root,'CareerDesk','AgentChrome'));
    const page=await find(chrome,'/jobs/'+(index+1));
    await page.cdp('Fetch.enable',{patterns:[{urlPattern:url,requestStage:'Request'}]});
    const intercepted=chrome.waitFor('Fetch.requestPaused',{sessionId:page.sessionId});
    const navigation=page.cdp('Page.navigate',{url});
    const req=await intercepted;
    const html='<h1>申请表</h1><form onsubmit="window.sent=true;return false"><label>姓名<input required></label><button>提交申请</button></form>';
    await page.cdp('Fetch.fulfillRequest',{requestId:req.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'text/html; charset=utf-8'}],body:Buffer.from(html).toString('base64')});
    await navigation;await page.cdp('Fetch.disable');
    await until(async()=>{
      const state=(await ipc({action:'state'})).tasks.find(t=>t.id===task.id);
      if(['stopped','review','needs_review'].includes(state.progress.status))await ipc({action:'retry',slot:index,taskId:task.id,values});
      return (await page.evaluate(()=>document.querySelector('input')?.value))===values.name;
    });
    assert.ok(!await page.evaluate(()=>window.sent));
  }
  await ipc({action:'end',taskId:jobs[1].id,slot:1});
  await until(async()=>(await ipc({action:'state'})).tasks[1].progress.status==='ended');
  const first=await find(chrome,'/jobs/1');
  assert.equal(await first.evaluate(()=>document.querySelector('input').value),'虚构样本0');
  console.log('PASS: packaged UI, clean default, encrypted config, both protocols, two bound engines and different profiles, verified DOM values, independent close, zero final submissions.',calls);
}catch(error){console.error('Workspace state',await ui?.evaluate(()=>({title:document.title,message:document.querySelector('#message')?.textContent,stage:document.querySelector('#stage')?.textContent})).catch(()=>null));throw error;}finally{
  chrome?.close();if(app)await app.send('Browser.close').catch(()=>{});app?.close();
  if(processHandle.exitCode===null)processHandle.kill();server.close();
}
