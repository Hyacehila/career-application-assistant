import { clickTask } from './workbench.mjs';
import assert from 'node:assert/strict';
import path from 'node:path';
import { access,rename,mkdir,rmdir } from 'node:fs/promises';
import { reserveWriter } from '../chrome.mjs';

// The package runs with LOCALAPPDATA redirected to a new test directory.
// A second CDP client owns this synthetic Chrome and provides the fixture.
// No part of this test discovers a real Chrome profile or contacts a model.
export async function checkExistingChrome({root,ui,helperRequest,reloadWorkbench,server,form,loginPage,until,wait,servePage,
    screenshot,browser,hold,pending,release,step}){
  const folder=path.join(root,'Google','Chrome','User Data');
  const endpoint='http://127.0.0.1:'+server.address().port+'/model';
  const subscriber='13'+'0'.repeat(9);
  const values={name:'虚构样本',phone:'(+86) '+subscriber,'label:求职偏好[0].意向部门':'模拟部门'};
  const url='https://careerdesk-fixture.invalid/jobs/1#/job/record/apply';
  const ipc=payload=>ui.evaluate(p=>window.desk.request(p),payload);
  const state=()=>ipc({action:'state'});
  const click=id=>ui.evaluate(id=>document.getElementById(id).click(),id);
  const stored={...values,'label:未归类的旧字段':'仅留在本机'};
  await helperRequest({action:'save',slot:0,values:stored});
  await helperRequest({action:'saveModels',slot:0,values:{active:'custom',
    custom:JSON.stringify({endpoint,format:'openai',model:'synthetic',key:'synthetic-token'})}});
  await reloadWorkbench();
  await helperRequest({action:'save',slot:1,values:{'label:最高学位':'硕士',
    'label:教育经历[1].学历':'本科','label:教育经历[1].学位':'工学学士'}});
  // With records, stale top-level answers must not override the first row.
  assert.deepEqual(await ipc({action:'load',slot:1}),{'label:教育经历[1].学历':'工学学士'});
  await ipc({action:'save',slot:1,values:{'label:学历层次':'研究生','label:教育经历[2].学位':'学士'}});
  assert.deepEqual(await helperRequest({action:'load',slot:1}),{'label:教育经历[2].学历':'学士'});
  await ipc({action:'save',slot:1,values:{'label:学历层次':'研究生'}});
  assert.deepEqual(await helperRequest({action:'load',slot:1}),{'label:教育经历[1].学历':'研究生'});
  assert.equal((await state()).useExistingChrome,false);
  await click('navBrowser');
  assert.equal(await ui.evaluate(()=>!document.getElementById('browserSettings').hidden &&
    !document.getElementById('useExistingChrome').checked),true);
  await click('useExistingChrome');
  await until(async()=>(await state()).useExistingChrome);
  await ui.waitFor(()=>!document.querySelector('main').inert);
  await screenshot('browser-settings.png',984,692);
  await click('afterBrowser');
  assert.equal(await ui.evaluate(()=>!document.getElementById('browserHint').hidden),true);
  step('no endpoint');
  await ui.evaluate(url=>{document.getElementById('url').value=url;document.getElementById('open').click();},url);
  const task=await until(async()=>(await state()).tasks[0]);
  assert.deepEqual(task.values,values);
  assert.deepEqual(await helperRequest({action:'load',slot:0}),stored);
  assert.equal(task.useExisting,true);
  const control=(action,data={})=>ipc({action,taskId:task.id,slot:0,...data});
  const progress=async()=> (await state()).tasks[0].progress;
  async function expect(status,code){
    const result=await until(async()=>{
      const event=await progress();
      return event.status===status || ['stopped','review','needs_review','login_required','paused'].includes(event.status) && event;
    });
    const event=result===true?await progress():result;
    assert.equal(event.status,status,JSON.stringify([event.status,event.code,event.reasons]));
    assert.equal(event.code,code);
    if(status!=='ended')assert.equal(event.released,true);
    return event;
  }
  const retry=()=>control('retry',{values});
  await expect('stopped','CHROME_DEBUG_DISABLED');
  await assert.rejects(access(folder));
  await assert.rejects(access(path.join(root,'CareerDesk','AgentChrome')));
  const host=await browser(folder);
  async function pageFor(address,html=form){
    const page=await host.tab('about:blank');
    await servePage(host.cdp,page,address.split('#')[0],html);
    if(address.includes('#'))await page.evaluate(address=>history.replaceState(null,'',address),address);
    await until(async()=>(await page.info()).url===address);
    return page;
  }
  const other=await pageFor(url.replace('record','another'));
  const tabIds=async()=>(await host.targets()).filter(t=>t.type==='page').map(t=>t.targetId).sort();
  const initial=await tabIds();
  step('no matching page');
  await retry();await expect('stopped','OPEN_TAB_MISSING');
  assert.deepEqual(await tabIds(),initial);
  const page=await pageFor(url),duplicate=await pageFor(url);
  step('duplicate');
  await retry();await expect('stopped','MULTIPLE_MATCHING_TABS');
  await duplicate.close();
  const value=page=>page.evaluate(()=>document.querySelector('input').value);
  const lock=()=>reserveWriter('shared-target:'+page.targetId,'TAB_IN_USE');
  async function free(){
    const unlock=await lock();
    await unlock();
  }
  step('another instance');
  const unlock=await lock();
  try{await retry();await expect('stopped','TAB_IN_USE');}
  finally{await unlock();}
  const active=async()=>{
    hold();
    await retry();
    await until(async()=>pending() || (await progress()).status==='stopped');
    const event=await progress();
    assert.equal(event.status,'model_wait',JSON.stringify([event.status,event.code]));
    assert.ok(pending());
    await assert.rejects(lock(),/TAB_IN_USE/);
  };
  step('manual handoff');
  await active();
  await ui.waitFor(()=>!document.getElementById('pause').hidden && document.getElementById('focus').hidden);
  await screenshot('existing-task.png',984,692);
  await click('pause');
  await expect('paused');
  await free();
  release();await wait(250);assert.equal(await value(page),'');
  step('two shared targets with independent release');
  const parallelUrl=url.replace('record','parallel');
  const parallel=await pageFor(parallelUrl);
  await active();
  const secondValues={name:'另一份虚构资料'};
  const second=await ipc({action:'open',url:parallelUrl,slot:1,values:secondValues});
  const secondState=async()=>(await state()).tasks.find(entry=>entry.id===second.id)?.progress;
  await until(async()=>['review','needs_review','stopped'].includes((await secondState())?.status));
  const finished=await secondState();
  assert.equal(finished.status,'review');
  assert.equal(finished.released,true);
  assert.equal(await value(parallel),secondValues.name);
  assert.equal(await value(page),'');
  assert.equal((await progress()).status,'model_wait');
  await assert.rejects(lock(),/TAB_IN_USE/);
  const unlockSecond=await reserveWriter('shared-target:'+parallel.targetId,'TAB_IN_USE');
  await unlockSecond();
  await ipc({action:'end',taskId:second.id,slot:1});
  await until(async()=>(await secondState())?.status==='ended');
  assert.equal(await parallel.evaluate(()=>!!window.sent),false);
  await parallel.close();
  await control('pause');await expect('paused');await free();
  release();await wait(250);assert.equal(await value(page),'');
  step('late same-origin form edit');
  await active();
  await page.evaluate(async()=>{
    const frame=document.createElement('iframe');
    frame.id='nested-edit';
    const ready=new Promise(resolve=>{frame.onload=resolve;});
    frame.srcdoc='<label>附加说明<input></label>';document.body.append(frame);await ready;
    const field=frame.contentDocument.querySelector('input');
    field.value='外部输入';field.dispatchEvent(new Event('input',{bubbles:true}));
  });
  await expect('stopped','EXTERNAL_EDIT');await free();
  release();await wait(250);
  assert.equal(await value(page),'');
  assert.equal(await page.evaluate(()=>{
    const frame=document.getElementById('nested-edit');
    const preserved=frame.contentDocument.querySelector('input').value==='外部输入';
    frame.remove();return preserved;
  }),true);
  step('external edit');
  await active();
  const began=Date.now();
  await page.evaluate(()=>{
    const el=document.querySelector('input');
    el.focus();el.value='其他人填写';el.dispatchEvent(new Event('input',{bubbles:true}));
  });
  await expect('stopped','EXTERNAL_EDIT');
  const latency=Date.now()-began;
  assert.ok(latency<5000);
  await free();
  release();await wait(300);
  assert.equal(await value(page),'其他人填写');
  step('sensitive conflict');
  await retry();await expect('stopped','SENSITIVE_VALUE_CONFLICT');
  assert.equal(await value(page),'其他人填写');
  await page.evaluate(()=>{document.querySelector('input').value='';});
  step('settings off');
  await active();
  await ipc({action:'setBrowserMode',enabled:false});
  await expect('paused');await free();
  await assert.rejects(retry());
  release();await ipc({action:'setBrowserMode',enabled:true});
  step('opt out during a settings write failure');
  await active();
  const file=path.join(root,'CareerDesk','browser.bin');
  await rename(file,file+'.bak');
  try{
    await mkdir(file);
    await assert.rejects(ipc({action:'setBrowserMode',enabled:false}),/保存失败/u);
    await expect('paused');await free();
    assert.equal((await state()).useExistingChrome,false);
    await assert.rejects(retry());
  }finally{
    release();
    await rmdir(file);
    await rename(file+'.bak',file);
  }
  await ipc({action:'setBrowserMode',enabled:true});
  step('same page navigation');
  await active();
  await page.evaluate(()=>{location.hash='changed';});
  await expect('stopped','PAGE_CHANGED');await free();
  release();
  const replacement=await pageFor(url);
  await retry();await expect('stopped','ORIGINAL_TAB_LOST');
  assert.equal(await value(replacement),'');
  await replacement.close();
  await page.evaluate(url=>history.replaceState(null,'',url),url);
  step('online profile protection');
  await page.evaluate(()=>{document.body.insertAdjacentHTML('beforeend','<label id="sync"><input type="checkbox" checked>同步更新在线简历</label>');});
  await retry();await expect('stopped','ONLINE_RESUME_SYNC');
  assert.equal(await value(page),'');
  await page.evaluate(()=>document.getElementById('sync').remove());
  step('another pointer during a write');
  await page.evaluate(()=>{
    document.querySelector('input').addEventListener('input',()=>{
      window.interrupted=true;
      document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,composed:true}));
    },{once:true});
  });
  await retry();await expect('stopped','EXTERNAL_EDIT');await free();
  assert.equal(await page.evaluate(()=>window.interrupted),true);
  assert.equal(await page.evaluate(()=>!!window.sent),false);
  step('login handoff');
  await page.evaluate(html=>{document.body.innerHTML=html;},loginPage);
  await retry();await expect('login_required','LOGIN_REQUIRED');await free();
  await page.evaluate(html=>{document.body.innerHTML=html;},form);
  const before=await tabIds();
  await control('confirmLogin');
  await until(async()=>(await progress()).status!=='login_required');
  const done=await expect('review');
  assert.equal(done.verified,1);
  assert.equal(await value(page),values.name);
  assert.equal(await value(other),'');
  assert.equal(await page.evaluate(()=>!!window.sent),false);
  await free();
  step('separate calling code and national mobile number');
  await page.evaluate(number=>{
    document.querySelector('form').insertAdjacentHTML('beforeend',
      '<div class="field"><div class="title">手机号码 *</div><div class="phone">'+
      '<div class="code"><div><span>+86</span><input role="combobox"></div></div>'+
      '<div><input id="mobile" placeholder="请输入手机号" maxlength="11"></div></div></div>');
    document.querySelector('#mobile').value=number;
  },subscriber);
  await retry();
  assert.equal((await expect('review')).verified,2);
  assert.equal(await page.evaluate(()=>document.querySelector('#mobile').value),subscriber);
  await page.evaluate(()=>{document.querySelector('.code span').textContent='+852';});
  await retry();
  const prefix=await expect('stopped','PHONE_PREFIX_CONFLICT');
  assert.equal(prefix.reviewItems[0].code,'PHONE_PREFIX_CONFLICT');
  assert.ok(!JSON.stringify(prefix.reviewItems).includes(subscriber));
  await page.evaluate(()=>{
    document.querySelector('.code span').textContent='+86';
    document.querySelector('#mobile').value='13'+'1'.repeat(9);
  });
  await retry();
  const conflict=await expect('stopped','PHONE_NUMBER_CONFLICT');
  assert.equal(conflict.reviewItems[0].label,'手机号码');
  assert.equal(conflict.reviewItems[0].code,'PHONE_NUMBER_CONFLICT');
  await ui.waitFor(()=>document.querySelector('#issueList strong')?.textContent==='手机号码');
  await screenshot('existing-conflict.png',984,692);
  assert.equal(await page.evaluate(()=>document.querySelector('#mobile').value),'13'+'1'.repeat(9));
  await page.evaluate(()=>{document.querySelector('#mobile').value='';});
  await retry();
  assert.equal((await expect('review')).verified,2);
  assert.deepEqual(await page.evaluate(()=>[document.querySelector('#mobile').value,document.querySelector('.code span').textContent]),
    [subscriber,'+86']);
  await control('end');await expect('ended');
  assert.deepEqual(await tabIds(),before);
  assert.equal(await value(page),values.name);
  step('delete an active shared tab while waiting on the model');
  hold();
  const activeTask=await ipc({action:'open',slot:0,url:url.replace('record','another'),values});
  await until(async()=>pending());
  const acquire=()=>reserveWriter('shared-target:'+other.targetId,'TAB_IN_USE');
  await assert.rejects(acquire(),/TAB_IN_USE/);
  await reloadWorkbench();
  await clickTask(ui,activeTask.id,'delete');
  await ui.waitFor(()=>document.getElementById('entryDialog').open);
  await click('entryConfirm');
  await ui.waitFor(()=>!document.getElementById('entryDialog').open);
  assert.ok(!(await state()).tasks.some(entry=>entry.id===activeTask.id));
  const unlockDeleted=await acquire();
  await unlockDeleted();
  release();
  await reloadWorkbench();
  assert.equal(await value(other),'');
  assert.equal(await other.evaluate(()=>!!window.sent),false);
  assert.deepEqual(await tabIds(),before);
  await assert.rejects(access(path.join(root,'CareerDesk','AgentChrome')));
  console.log('PASS: shared Chrome opt-in, exact tab, lock, two-client handoff, delayed response, sensitive conflict, mode off, page change, login, no submission.',{latency});
}
