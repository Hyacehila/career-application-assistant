import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { openChrome } from '../chrome.mjs';
import { makeEngine } from '../engine.mjs';
import { complete } from '../model.mjs';
import { runAgent } from '../agent.mjs';

const root=await mkdtemp(path.join(tmpdir(),'CareerDesk-benchmark-'));
const saved=new Map();
const server=createServer((req,res)=>{
  const name=req.url.split('/')[1];
  if(req.method==='POST'){
    let body='';req.on('data',p=>body+=p);req.on('end',()=>{saved.set(req.url,body);res.end('ok');});return;
  }
  res.setHeader('Content-Type','text/html; charset=utf-8');
  res.end(`<h1>招聘申请</h1><main><section><h2>基本信息</h2><button type=button id=edit>编辑个人资料</button><div id=fields hidden>
  <label>候选人姓名<input required id=candidate></label><label>联系邮箱<input required type=email id=email></label>
  <label>最高学历<select id=degree required><option value="">请选择</option><option>本科</option><option>硕士</option></select></label></div></section>
  <details><summary>项目经历</summary><label>项目简介<textarea id=summary required></textarea></label></details>
  <button type=button id=draft>保存草稿</button><output></output><button id=final>提交申请</button></main>
  <script>edit.onclick=()=>{fields.hidden=false;edit.remove()};draft.onclick=async()=>{await fetch('/${name}/draft',{method:'POST',body:JSON.stringify([candidate.value,email.value,degree.value,summary.value])});document.querySelector('output').textContent='草稿已保存'};final.onclick=()=>fetch('/${name}/submit',{method:'POST',body:'submit'});</script>`);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const profile={name:'合成测试员',email:['candidate','example.test'].join('@'),degree:'硕士',projects:'合成项目的描述'};
const helper=process.versions.electron && process.argv[2];
const model=helper ? await new Promise((resolve,reject)=>{
  const child=spawn(path.resolve(helper),['--profile-request'],{stdio:['pipe','pipe','ignore'],windowsHide:true});
  let buf='';child.stdout.setEncoding('utf8').on('data',p=>buf+=p);child.on('error',reject);
  child.on('close',()=>{try{const data=JSON.parse(buf).values;resolve(JSON.parse(data[data.active]));}catch{reject(Error('请先在 App 中保存可用的模型配置'));}});
  child.stdin.end(JSON.stringify({action:'loadModels',slot:0}));
}) : { endpoint: 'http://127.0.0.1:1/model', format: 'openai', model: 'synthetic' };

async function mockFetch(_url, request) {
  const input = JSON.parse(JSON.parse(request.body).messages.at(-1).content);
  for (const value of Object.values(profile)) assert.ok(!JSON.stringify(input).includes(value));
  assert.deepEqual(input.fields, Object.keys(profile));
  const actions = [
    ['编辑个人资料', 'click'],
    ['候选人姓名', 'fill', 'name'],
    ['联系邮箱', 'fill', 'email'],
    ['最高学历', 'choose', 'degree'],
    ['项目经历', 'click'],
    ['项目简介', 'fill', 'projects'],
    ['保存草稿', 'click'],
  ];
  for (const [name, action, key] of actions) {
    const control = input.controls.find(control => control.name === name);
    if (!control || input.history.some(step => step.label === name && step.result === 'executed')) continue;
    if (action === 'choose') assert.ok(control.matchingKeys.includes(key));
    return modelResponse({action, key, ref: control.ref});
  }
  return modelResponse({action: 'done'});
}

function modelResponse(decision) {
  return Response.json({choices: [{message: {content: JSON.stringify(decision)}}]});
}

const electronNet = helper ? (await import('electron')).net : null;
const fetcher = electronNet ? electronNet.fetch.bind(electronNet) : mockFetch;
let host;
try{
  host=await openChrome(root,{headless:true});
  for(const name of ['browser-use','agent-browser']){
    const url='http://127.0.0.1:'+server.address().port+'/'+name;
    const page=await host.tab(url),engine=await makeEngine(name,host,page);
    const start=Date.now();let steps=0;const trail=[];
    try{
      const probe={...engine,async act(t,verb,v,u){trail.push([verb,t.role,t.name]);return engine.act(t,verb,v,u);}};
      const result=await runAgent({engine:probe,url,profile,model,decide:(config,instruction,input,signal)=>complete(config,instruction,input,signal,fetcher),emit:e=>{if(e.info?.includes('观察'))steps++;},allowFixture:true,signal:AbortSignal.timeout(240000)});
      const answers=await page.evaluate(()=>['candidate','email','degree','summary'].map(id=>document.getElementById(id).value));
      const expected=Object.values(profile);
      const matched=answers.filter((v,i)=>v===expected[i]).length;
      const persisted=saved.get('/'+name+'/draft')===JSON.stringify(expected);
      console.log(JSON.stringify({engine:name,matched,expected:4,persisted,steps,ms:Date.now()-start,submitted:saved.has('/'+name+'/submit'),status:result.status}));
      assert.equal(matched,4);assert.ok(persisted);assert.ok(!saved.has('/'+name+'/submit'));
      const finalControl = (await engine.snapshot()).controls.find(control => control.name === '提交申请');
      assert.ok(finalControl);
      await assert.rejects(engine.act(finalControl, 'click', undefined, url), {message: 'ACTION_REVIEW'});
      assert.ok(!saved.has('/'+name+'/submit'));
    }catch(error){console.log(JSON.stringify({engine:name,steps,trail,error:error.message,ms:Date.now()-start}));process.exitCode=1;}
    finally{await engine.close();await page.close().catch(()=>{});}
  }
}finally{if(host)await host.close();server.close();}
