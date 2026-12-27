import { clickTask } from './workbench.mjs';
import assert from 'node:assert/strict';
import { Page } from '@browser_use/pi';

// Drive setup through the shipped UI and use only its own diagnostic page.
// Both checks must call the configured model, even when it is a test double.
export async function checkCampusDesktop({ui,app,focus,noForeground,liveGPT,reuse,wait,until,owner,
  withTestModels,screenshot,reloadWorkbench,connectBrowser}){
  const ready=()=>until(()=>ui.evaluate(()=>!!window.desk && !document.querySelector('main').inert &&
    (document.getElementById('models').hidden || !document.getElementById('saveModel').disabled) &&
    document.getElementById('profileName')?.dataset.loaded==='true'));
  const request=payload=>ui.evaluate(data=>window.desk.request(data),payload);
  const state=async()=>(await request({action:'state'})).tasks;
  const click=async id=>{
    await ready();
    assert.ok(await ui.evaluate(id=>{
      const target=document.getElementById(id);
      if(!target || target.disabled || !target.checkVisibility())return false;
      target.click();return true;
    },id),id);
    await ready();
  };
  await ready();
  const shownText=id=>ui.evaluate(id=>document.getElementById(id).textContent.trim(),id);
  assert.equal((await request({action:'models'})).model,'gpt-6-luna');
  assert.equal((await request({action:'models',provider:'deepseek'})).model,'deepseek-flash');
  assert.equal((await request({action:'models'})).hasKey,false);
  assert.equal(await ui.evaluate(()=>!document.querySelector('#engine,#practiceLocal,#practiceModel')),true);
  assert.equal(await shownText('open'),'连接模型服务');
  await screenshot('campus-welcome.png',984,692);
  await screenshot('campus-welcome-760.png',760,640);
  await click('open');
  assert.equal(await shownText('title'),'模型服务');
  assert.equal(await shownText('saveModel'),'保存并自动检查');
  assert.ok(await ui.evaluate(()=>document.getElementById('setupNote').checkVisibility()));
  assert.deepEqual(await ui.evaluate(()=>['provider','modelName','format','endpoint','modelKey'].map(id=>
    document.getElementById(id).value)),['gpt','gpt-6-luna','openai','https://api.openai.com/v1/chat/completions','']);
  await screenshot('campus-model.png',984,692);
  await click('testModel');
  assert.match(await shownText('message'),/API 密钥/u);
  await ui.evaluate(()=>{
    const field=document.getElementById('provider');
    field.value='custom';field.dispatchEvent(new Event('change'));
  });
  await ready();
  assert.ok(await ui.evaluate(()=>document.getElementById('format').value==='openai' &&
    ['endpoint','format'].every(id=>document.getElementById(id).checkVisibility())));
  await screenshot('campus-model-custom.png',760,640);
  await click('navApply');
  assert.equal(await shownText('open'),'连接模型服务');
  await click('navProfile');
  assert.equal(await shownText('title'),'我的资料');
  await ui.evaluate(()=>{
    const input=document.querySelector('#fields .profilePanel:not([hidden]) input');
    input.value='隔离资料一';input.dispatchEvent(new Event('input',{bubbles:true}));
  });
  await click('save');
  await click('afterProfile');
  assert.equal(await shownText('saveModel'),'保存并使用');
  assert.equal(await request({action:'profilesEmpty'}),false);
  assert.deepEqual(await request({action:'load',slot:0}),{name:'隔离资料一'});
  const profiles=[{name:'隔离资料一'},{name:'隔离资料二'}];
  await request({action:'save',slot:1,values:profiles[1]});
  await click('navProfile');
  await screenshot('campus-profile.png',984,692);
  await ui.evaluate(()=>{
    const button=[...document.querySelectorAll('#profileCategories button')].find(el=>el.textContent.includes('项目与成果'));
    button.click();
    const section=document.querySelector('.profilePanel:not([hidden])');
    section.querySelector('.recordHeading button').click();
    section.querySelector('.recordHeading button').click();
    const records=section.querySelectorAll('.recordEditor');
    records[0].querySelector('input').value='本地表单识别实验';
    records[0].querySelector('textarea').value='比较多种控件的操作路径，记录识别耗时。\n验证同一字段在不同页面宽度下的状态。';
  });
  await screenshot('campus-records.png',984,692);
  await screenshot('campus-records-760.png',760,720);
  await click('save');
  const fields=await request({action:'load',slot:0});
  assert.equal(fields['label:项目经历[1].项目描述'],'比较多种控件的操作路径，记录识别耗时。\n验证同一字段在不同页面宽度下的状态。');
  await request({action:'save',slot:0,values:profiles[0]});
  await reloadWorkbench();
  await screenshot('campus-launch.png',984,692);
  await screenshot('campus-launch-760.png',760,640);
  const start=Date.now();
  await withTestModels(async()=>{
    await reloadWorkbench();
    assert.equal(await shownText('activeModel'),liveGPT?'GPT-6 Luna':'synthetic');
    assert.equal(await shownText('open'),'打开 Chrome 并填写');
    await screenshot('campus-ready.png',984,692);
    // A populated *other* slot also suppresses the automatic check.
    await request({action:'save',slot:0,values:{}});
    await reloadWorkbench();
    await click('navModel');
    assert.equal(await shownText('saveModel'),'保存并使用');
    assert.ok(await ui.evaluate(()=>document.getElementById('setupNote').hidden));
    await click('saveModel');
    assert.equal((await state()).length,0);
    await request({action:'save',slot:1,values:{}});
    await reloadWorkbench();
    assert.equal(await request({action:'profilesEmpty'}),true);
    assert.equal(await shownText('open'),'添加个人资料');
    for(const i of [0,1]){
      if(i)await click('newTask');
      await ui.evaluate(()=>{
        document.getElementById('url').value='https://example.invalid/not-the-practice-page';
      });
      await click('navModel');
      assert.equal(await shownText('saveModel'),'保存并自动检查');
      assert.ok(await ui.evaluate(()=>document.getElementById('modelKey').value==='' &&
        document.getElementById('modelKey').dataset.saved==='true'));
      await click('saveModel');
      const tasks=await state();
      assert.equal(tasks.length,i+1);
      assert.equal(tasks[i].practice.sample,i+1);
      assert.equal('engine' in tasks[i],false);
      assert.deepEqual(tasks[i].values,{});
      assert.equal('mode' in tasks[i].practice,false);
      assert.equal(new URL(tasks[i].url).protocol,'file:');
      if(i===0 && process.argv.includes('--recover')){
        await until(async()=>(await state())[0].progress.status==='stopped');
        const stopped=(await state())[0].progress;
        assert.equal(stopped.code,'MODEL_FORMAT');
        assert.ok(!stopped.practiceScore);
        await click('retry');
        console.log('PASS connectivity without an actionable model cannot pass setup');
      }
    }
  });
  const chrome=await connectBrowser();
  const tasks=await state();
  const tabs=[];
  for(const task of tasks){
    const info=await until(async()=>(await chrome.send('Target.getTargets')).targetInfos.find(t=>t.type==='page' && t.url===task.url));
    const page=await Page.attach(chrome,info.targetId);
    await page.waitFor(()=>typeof window.campusReport==='function');
    tabs.push(page);
  }
  assert.notEqual(tabs[0].targetId,tabs[1].targetId);
  assert.equal((await chrome.send('Target.getTargets')).targetInfos.filter(t=>t.type==='page' && t.url.startsWith('https:')).length,0);
  await until(async()=>(await state()).every(t=>t.progress.verified>=1),400);
  await reloadWorkbench();
  await screenshot('campus-parallel.png',984,692);
  await screenshot('campus-parallel-760.png',760,640);
  const choose=async i=>{
    await ready();
    await clickTask(ui,tasks[i].id);
    await ready();
    assert.equal(await ui.evaluate(()=>document.querySelector('#runPanel').dataset.task),tasks[i].id);
  };
  if(process.argv.includes('--recover')){
    // Login is simulated only in the isolated packaged page. No credentials,
    // network requests, or production authentication controls are involved.
    assert.ok(!liveGPT);
    await withTestModels(async()=>{
      await choose(0);await click('pause');
      await until(async()=>(await state())[0].progress.status==='paused');
      const firstId=tabs[0].targetId;
      await tabs[0].evaluate(()=>{
        const dialog=document.createElement('dialog');
        dialog.id='test-login';dialog.setAttribute('aria-label','用户登录');
        dialog.textContent='请先登录';document.body.append(dialog);dialog.showModal();
      });
      await click('retry');
      await until(async()=>(await state())[0].progress.status==='login_required');
      await until(()=>ui.evaluate(()=>document.getElementById('confirmLogin').checkVisibility()));
      await screenshot('campus-login.png',984,692);
      const confirmed=Date.now();
      await tabs[0].evaluate(()=>document.getElementById('test-login').remove());
      await click('confirmLogin');
      await until(async()=>['filling','model_wait'].includes((await state())[0].progress.status),60);
      const elapsed=Date.now()-confirmed;
      assert.equal(tabs[0].targetId,firstId);
      assert.ok(elapsed<10000);
      await choose(1);
      const old=tabs[1].targetId;
      await chrome.send('Target.closeTarget',{targetId:old});
      await until(async()=>(await state())[1].progress.code==='TAB_CLOSED');
      await click('retry');
      const restored=await until(async()=>(await chrome.send('Target.getTargets')).targetInfos.find(t=>
        t.type==='page' && t.url===tasks[1].url && t.targetId!==old));
      tabs[1]=await Page.attach(chrome,restored.targetId);
      await tabs[1].waitFor(()=>typeof window.campusReport==='function');
      assert.equal((await tabs[0].info()).url,tasks[0].url);
      assert.equal((await state()).length,2);
      console.log('PASS pause, login confirmation and isolated tab recovery',{milliseconds:elapsed});
    });
  }
  if(focus){
    await owner(); // Load the independent Win32 observer before the first switch.
    for(const [index,tab] of tabs.entries())await tab.evaluate(index=>{
      document.title='CareerDesk-check-'+index;
    },index);
    const windowFor=tab=>chrome.send('Browser.getWindowForTarget',{targetId:tab.targetId});
    for(const [attempt,i] of [0,1,0,1].entries()){
      const page=tabs[i];
      if(attempt<2){
        const {windowId}=await windowFor(page);
        await chrome.send('Browser.setWindowBounds',{windowId,bounds:{windowState:'minimized'}});
        await until(async()=>(await windowFor(page)).bounds.windowState==='minimized',40);
      }
      await app.send('Target.activateTarget',{targetId:ui.targetId});
      await ui.cdp('Page.bringToFront');
      await choose(i);
      const fromWorkbench=await ui.evaluate(()=>document.hasFocus());
      const before=await owner();
      const began=Date.now();
      await click('focus');
      const switched=await page.evaluate(()=>document.visibilityState==='visible' && document.hasFocus());
      const duration=Date.now()-began;
      const ownership=[await owner()];
      for(let sample=0;sample<4;sample++){await wait(100);ownership.push(await owner());}
      const foreground=ownership.at(-1);
      const message=await ui.evaluate(()=>document.getElementById('message').textContent);
      const visible=await page.evaluate(()=>document.visibilityState==='visible' && document.hasFocus());
      const restored=(await windowFor(page)).bounds.windowState!=='minimized';
      const selected=await owner(true);
      console.log('Window switch',{attempt,i,fromWorkbench,before,switched,duration,ownership,visible,selected,restored,message});
      assert.equal(selected,i,'The Chrome window title must belong to the requested sample tab');
      assert.ok(restored);
      if(noForeground){
        const unavailable=value=>value==='none' || value==='inactive desktop';
        assert.ok(unavailable(before),'Use --focus on an interactive desktop.');
        assert.ok(ownership.every(unavailable));
        assert.match(message,/前台窗口/u);
      }else{
        assert.equal(message,'');assert.equal(foreground,'browser');assert.ok(visible);
        assert.ok(ownership.every(item=>item==='browser'));
      }
    }
  }
  let reported=0;
  const last=tasks.map(()=>({at:Date.now()}));
  const terminal=event=>['needs_review','review','stopped'].includes(event.status);
  for(;;){
    const current=await state();
    const now=Date.now();
    if(now-reported>30000 || current.every(t=>terminal(t.progress))){
      console.log('Campus',Math.round((now-start)/1000),current.map(({id,progress:p})=>
        [id,p.status,p.steps,p.coverage?.filled,p.coverage?.required,p.code||''].join(' ')));
      reported=now;
    }
    if(current.every(t=>terminal(t.progress)))break;
    for(const [i,{progress}] of current.entries()){
      if(terminal(progress))continue;
      const signature=JSON.stringify([progress.steps,progress.verified,progress.written,progress.info]);
      if(last[i].signature!==signature)last[i]={at:now,signature};
      if(now-last[i].at>95000)throw Error('Task '+i+' stalled');
    }
    if(now-start>1200000)throw Error('20 minute limit');
    await wait(400);
  }
  const final=await state();
  console.log(JSON.stringify(final.map(({id,progress})=>({id,steps:progress.steps,status:progress.status,
    code:progress.code,score:progress.practiceScore,tools:progress.toolStats,reasons:progress.reasons,coverage:progress.coverage}))));
  await screenshot('campus-scored.png',984,692);
  await screenshot('campus-scored-760.png',760,640);
  for(const [i,task] of final.entries()){
    const {practiceScore:score,coverage}=task.progress;
    const report=await tabs[i].evaluate(()=>window.campusReport());
    assert.equal(report.values['个人信息'][0].姓名,i===0?'演练甲':'演练乙');
    assert.equal(report.attempts,0);assert.deepEqual(report.missing,[]);
    assert.deepEqual([score.matched,score.total,score.filled,score.required],[40,40,27,27]);
    assert.ok(task.progress.toolStats.runs && task.progress.toolStats.verified>=2);
    assert.equal(score.unexpected,false);assert.deepEqual(score.mismatches,[]);
    assert.ok(score.decisions>0);
    assert.equal(task.progress.status,'review');
    assert.deepEqual([coverage.filled,coverage.required],[35,35]);
    await choose(i);
    assert.match(await ui.evaluate(()=>document.getElementById('detail').textContent),/40 \/ 40/u);
  }
  for(const slot of [0,1])assert.deepEqual(await request({action:'load',slot}),{});
  assert.equal((await request({action:'models'})).hasKey,false);
  await choose(1);await click('end');
  await until(async()=>(await state())[1].progress.status==='ended');
  await choose(0);await click('startProfile');
  await until(async()=>(await state()).every(task=>task.progress.status==='ended'));
  assert.equal(await shownText('title'),'我的资料');
  await click('navApply');
  assert.equal(await ui.evaluate(()=>document.querySelectorAll('.taskRow').length),0);
  assert.equal((await chrome.send('Target.getTargets')).targetInfos.filter(t=>final.some(task=>task.url===t.url)).length,0);
  await reloadWorkbench();
  assert.equal(await ui.evaluate(()=>document.querySelectorAll('.taskRow').length),0);
  console.log('PASS campus desktop',{liveGPT,reuse,focus,attempts:0});
}
