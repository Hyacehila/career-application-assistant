import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { sampleProfile,discardSample } from '../practice/sample.mjs';
import { contactForm,privacyQuestions,trackContactForm } from './contact-form.mjs';

async function clickPoint(ui,{x,y}){
  for(const type of ['mousePressed','mouseReleased']){
    await ui.cdp('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1});
  }
}

// Go through the visible list, including its real pointer hit targets at high zoom.
export async function clickTask(ui,id,action='open'){
  const choice=await ui.evaluate(({id,action})=>{
    const back=document.getElementById('backToList');
    if(back.checkVisibility())back.click();
    const button=[...document.querySelectorAll('.taskRow')].find(node=>!id || node.dataset.task===String(id));
    const target=action==='delete'?button?.closest('li').querySelector('.taskDelete'):button?.querySelector('.viewTask');
    if(!target?.checkVisibility() || target.closest('[inert]'))throw Error('Task control is not visible: '+id);
    target.closest('button').scrollIntoView({block:'nearest'});
    const rect=target.getBoundingClientRect();
    const x=rect.left+rect.width/2,y=rect.top+rect.height/2;
    if(!target.contains(document.elementFromPoint(x,y)))throw Error('Task control is obscured: '+id);
    return {x,y,task:button.dataset.task};
  },{id,action});
  await clickPoint(ui,choice);
  await ui.waitFor(({action,task})=>{
    if(action==='delete')return document.getElementById('entryDialog').open;
    const panel=document.getElementById('runPanel');
    return panel.checkVisibility() && panel.dataset.task===task;
  },{action,task:choice.task});
}

// Exercise the packaged WebView and its real task pipeline. Only the local
// fixture browser and mock model are used. No progress events are injected.
export async function checkWorkbench({ui,browser,servePage,listing,reloadWorkbench,until,screenshot}){
  const ipc=payload=>ui.evaluate(p=>window.desk.request(p),payload);
  const select=id=>clickTask(ui,id);
  const state=async id=>(await ipc({action:'state'})).tasks.find(task=>task.id===id).progress;
  const text=id=>ui.evaluate(id=>document.getElementById(id).textContent,id);
  const launch=async (html,values,route='/jobs/'+randomUUID()+'/apply')=>{
    const url='https://careerdesk-fixture.invalid'+route;
    const page=await browser.tab('about:blank');
    await servePage(browser.cdp,page,url,html);
    const {id}=await ipc({action:'open',slot:0,url,values});
    return {id,page};
  };
  const settled=id=>until(async()=>{
    const event=await state(id);
    if(['needs_review','review','stopped'].includes(event.status))return event;
  },700);
  const known={name:'演练甲',degree:'硕士'};
  const simple='<form onsubmit="window.sent=true;return false"><label>姓名<input value="演练甲" required></label><button>提交申请</button></form>';
  const ready=await launch('<title>云帆科技-校园招聘</title><h1>平台研发工程师</h1>'+simple,known);
  const first=await settled(ready.id);
  assert.equal(first.status,'review');
  assert.deepEqual(first.job,{company:'云帆科技',position:'平台研发工程师'});
  const opt=await launch(listing('松林软件','后端开发工程师')+simple.replace('<button>','<label>最高学位<input value="学士"></label><button>'),known);
  assert.equal((await settled(opt.id)).reviewItems[0].required,false);
  const sample=await sampleProfile();
  try{
    const values={...sample,'label:教育经历[2].成绩分位':'30%'};
    delete values['label:预计获取双证时间'];
    delete values['label:我确认开始填写'];
    const html=await readFile(new URL('../practice/campus.html',import.meta.url),'utf8');
    const item=await launch(html.replace(/<div class="job-head">.*?<\/div><h1>.*?<\/h1><p>.*?<\/p><\/div>/u,
      listing('星澜科技','智能体应用工程师【校招】')),values);
    await reloadWorkbench();
    await select(ready.id);
    const event=await settled(item.id);
    const report=await item.page.evaluate(()=>{const {required,filled,missing,attempts}=window.campusReport();return {required,filled,missing,attempts};});
    console.log('Packaged review',JSON.stringify({report,coverage:event.coverage,questions:event.questions,
      reasons:event.reasons,items:event.reviewItems,tools:event.toolStats,job:event.job}));
    assert.equal(event.status,'needs_review',JSON.stringify([event.code,event.reasons]));
    assert.deepEqual(report,{required:27,filled:24,missing:['预计获取双证时间','教育信息填写说明','成绩分位'],attempts:0});
    assert.deepEqual(event.questions,{required:27,filled:24});
    assert.deepEqual(event.reviewItems.map(item=>item.code).sort(),['DECLARATION_REVIEW','OPTION_AMBIGUOUS']);
    assert.equal(event.supplements.length,1);
    assert.equal(event.supplements[0].type,'month');
    assert.equal((await item.page.evaluate(()=>window.campusReport())).attempts,0);
    await ui.waitFor(id=>document.querySelector('.taskRow')?.dataset.task===id,item.id);
    assert.equal(await text('taskTitle'),'平台研发工程师','Background completion must not steal selection');
    await ui.evaluate(()=>document.getElementById('backToList').click());
    assert.ok(await ui.evaluate(()=>document.getElementById('monitor').checkVisibility() &&
      !document.getElementById('newApplication').checkVisibility() && !document.getElementById('runPanel').checkVisibility()));
    await ui.cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:10,y:10});
    console.log('Native WebView client',await ui.evaluate(()=>({width:innerWidth,height:innerHeight,scale:devicePixelRatio})));
    for(const [suffix,w,h,scale] of [['',984,692],['-760',760,600],['-1440',1440,900],['-200',492,346,2],['-minimum',380,300,2]]){
      await screenshot('task-list'+suffix+'.png',w,h,scale);
    }
    const visible=()=>ui.evaluate(()=>[...document.querySelectorAll('.taskRow')].filter(n=>n.checkVisibility()).map(n=>n.dataset.task));
    await ui.evaluate(()=>document.querySelector('[data-filter=ready]').click());
    assert.deepEqual(await visible(),[ready.id,opt.id]);
    await ui.evaluate(()=>{
      const search=document.querySelector('#taskQuery');
      search.value='松林';search.dispatchEvent(new Event('input'));
    });
    assert.deepEqual(await visible(),[opt.id]);
    await select(opt.id);
    await ui.evaluate(()=>document.getElementById('backToList').click());
    assert.deepEqual(await visible(),[opt.id]);
    assert.equal(await ui.evaluate(()=>document.activeElement.dataset.task),opt.id);
    await ui.evaluate(()=>document.querySelector('[data-filter=attention]').click());
    assert.deepEqual(await visible(),[]);
    assert.ok(await ui.evaluate(()=>document.getElementById('clearFilters').checkVisibility()));
    await ui.evaluate(()=>document.getElementById('clearFilters').click());
    assert.deepEqual(await visible(),[item.id,ready.id,opt.id]);
    await ui.evaluate(()=>document.getElementById('newTask').click());
    await ui.waitFor(()=>!document.querySelector('main').inert && document.getElementById('newApplication').checkVisibility());
    assert.equal(await ui.evaluate(()=>document.getElementById('monitor').checkVisibility()),false);
    await select(item.id);
    assert.equal(await text('stage'),'还有 3 项需要处理');
    assert.equal(await text('taskTitle'),'智能体应用工程师【校招】');
    assert.equal(await text('requiredStat'),'24 / 27');
    assert.equal(await ui.evaluate(()=>document.querySelectorAll('#issueList li').length),2);
    assert.equal(await ui.evaluate(()=>document.querySelectorAll('#supplements input[type=month]').length),1);
    assert.match(await text('issueList'),/第 1 条/u);
    assert.match(await text('issueList'),/教育信息填写说明/u);
    assert.doesNotMatch(await text('issueList'),/双证时间|冲突|演练甲|@example/u);
    assert.doesNotMatch(await text('taskList'),/invalid|需处理 0|\/jobs\//u);
    assert.ok(await ui.evaluate(()=>document.getElementById('activity').open &&
      !document.getElementById('monitor').checkVisibility() && !document.querySelector('#runPanel .taskDelete')));
    await ui.cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:10,y:10});
    await screenshot('review-fields.png',984,692);
    await screenshot('review-fields-760.png',760,600);
    await screenshot('review-fields-1440.png',1440,900);
    await screenshot('review-fields-200.png',492,346,2);
    await screenshot('review-fields-minimum.png',380,300,2);
    await ui.cdp('Emulation.setDeviceMetricsOverride',{width:492,height:346,deviceScaleFactor:2,mobile:false});
    try{
      await ui.cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
      await select(opt.id);
      assert.ok(await ui.evaluate(()=>{
        return document.documentElement.scrollWidth<=innerWidth+1 && document.getElementById('runPanel').checkVisibility() &&
          getComputedStyle(document.querySelector('.taskRow')).transitionDuration==='0s';
      }),'The third application must be accessible at 200% zoom with reduced motion');
      await select(item.id);
      assert.equal(await text('taskTitle'),'智能体应用工程师【校招】');
    }finally{
      await ui.cdp('Emulation.setEmulatedMedia',{features:[]});
      await ui.cdp('Emulation.clearDeviceMetricsOverride');
    }
    await ui.evaluate(()=>{
      const input=document.querySelector('#supplements input[type=month]');
      input.value='2027-07';input.dispatchEvent(new Event('input'));
    });
    await select(opt.id);
    assert.ok(await ui.evaluate(()=>document.querySelector('#optionalReview').open &&
      !document.querySelector('#optionalReview').hidden && document.querySelector('#browserReview').hidden));
    await ui.evaluate(()=>document.querySelector('#optionalTitle').click());
    assert.equal(await ui.evaluate(()=>document.querySelector('#optionalReview').open),false);
    await ui.evaluate(()=>document.querySelector('#optionalTitle').click());
    assert.match(await text('optionalList'),/已有内容/u);
    await screenshot('optional-review.png',984,692);
    await select(item.id);
    assert.equal(await ui.evaluate(()=>document.querySelector('#supplements input').value),'2027-07');
    await ui.evaluate(()=>document.getElementById('applySupplements').click());
    await until(async()=>(await state(item.id)).questions?.filled===25);
    const refreshed=await settled(item.id);
    assert.deepEqual(refreshed.questions,{required:27,filled:25});
    assert.equal(refreshed.reviewItems.length,2);
    assert.equal((await ipc({action:'load',slot:0}))['label:预计获取双证时间'],undefined);
    await reloadWorkbench();
    assert.ok(await ui.evaluate(()=>document.getElementById('monitor').checkVisibility()));
    await select(item.id);
    assert.equal(await text('stage'),'还有 2 项需要处理');
    assert.equal(await ui.evaluate(()=>document.querySelector('#localReview').hidden),true);
    await screenshot('review-two.png',984,692);
    assert.equal((await item.page.evaluate(()=>window.campusReport())).attempts,0);
    // A populated list must remain navigable below the fold, including at high zoom.
    const extra=[];
    for(const [company,position] of [
      ['青禾智能','智能体工程师（校招）'],['远山科技','数据分析师'],['有方实验室','搜索算法工程师'],
      ['南风设计','交互设计师'],['木棉云','服务端研发工程师'],['北辰科技','测试开发工程师'],
      ['虚构企业技术研发与智能设备事业群','分布式存储系统与基础架构研发工程师（校招专项计划）']
    ]){
      const job=await launch(listing(company,position)+simple,known);
      extra.push(job);
      assert.equal((await settled(job.id)).status,'review');
    }
    await reloadWorkbench();
    assert.equal((await visible()).length,10);
    await screenshot('task-list-long.png',984,692);
    await screenshot('task-list-long-760.png',760,600);
    await ui.cdp('Emulation.setFocusEmulationEnabled',{enabled:true});
    await ui.cdp('Emulation.setDeviceMetricsOverride',{width:984,height:692,deviceScaleFactor:1,mobile:false});
    try{
      const scroll=await ui.evaluate(()=>{
        const last=[...document.querySelectorAll('.taskRow')].at(-1);
        last.scrollIntoView({block:'center'});
        last.focus({preventScroll:true});
        return window.scrollY;
      });
      assert.ok(scroll>0);
      async function key(key,code){
        const fields={key,code:key,windowsVirtualKeyCode:code,nativeVirtualKeyCode:code};
        await ui.cdp('Input.dispatchKeyEvent',{type:'rawKeyDown',...fields});
        if(key==='Enter')await ui.cdp('Input.dispatchKeyEvent',{type:'char',text:'\r',unmodifiedText:'\r',...fields});
        await ui.cdp('Input.dispatchKeyEvent',{type:'keyUp',...fields});
      }
      await key('Enter',13);
      await ui.waitFor(()=>document.getElementById('runPanel').checkVisibility());
      assert.equal(await ui.evaluate(()=>document.getElementById('runPanel').dataset.task),extra.at(-1).id);
      await screenshot('long-title.png',984,692);
      await key('Escape',27);
      await ui.waitFor(()=>document.getElementById('monitor').checkVisibility());
      assert.equal(await ui.evaluate(()=>document.activeElement.dataset.task),extra.at(-1).id);
      assert.ok(Math.abs(await ui.evaluate(()=>window.scrollY)-scroll)<=2,'Lost list position');
      assert.ok(await ui.evaluate(()=>document.getElementById('taskQuery').getBoundingClientRect().top>=0),'Keep search visible');
      await screenshot('list-restored.png',984,692);
    }finally{
      await ui.cdp('Emulation.clearDeviceMetricsOverride');
      await ui.cdp('Emulation.setFocusEmulationEnabled',{enabled:false});
    }
    for(const job of extra)assert.equal(await job.page.evaluate(()=>!!window.sent),false);
    const declarations=['我确认以上信息真实','本人确认材料真实','同意背景调查','我已阅读隐私政策','同意加入人才库']
      .map(label=>'<label><input required type="checkbox">'+label+'</label>').join('');
    const unscoped=await launch(simple.replace('<button>',declarations+'<button>')+
      '<div class="field"><div class="title">上传简历 *</div><button type="button">上传简历</button>'+
      '<input hidden type="file" required></div>',{...known,resume:sample.resume,'label:资料真实性声明':'同意'},'/jobs/'+randomUUID());
    const warning=await settled(unscoped.id);
    assert.equal(warning.status,'needs_review');
    assert.deepEqual(warning.questions,{filled:1,required:7});
    assert.ok(warning.reviewItems.some(field=>field.code==='DECLARATION_PENDING'));
    assert.ok(warning.reviewItems.some(field=>field.code==='ATTACHMENT_SCOPE'));
    assert.equal(await unscoped.page.evaluate(()=>document.querySelector('[type=file]').files.length),0);
    assert.ok(!warning.attachments?.length);
    await reloadWorkbench();
    await select(unscoped.id);
    assert.equal(await text('taskTitle'),'申请 '+unscoped.id);
    assert.equal(await text('stage'),'还有 5 项需要处理');
    assert.match(await text('detail'),/再核对真实性声明/u);
    assert.match(await text('issueList'),/背景调查/u);
    assert.match(await text('issueList'),/加入人才库/u);
    assert.doesNotMatch(await text('issueList'),/待核对项|local value|我确认以上信息真实/u);
    assert.ok(!(await text('taskList')).includes('/jobs/'));
    const count=()=>ui.evaluate(()=>document.querySelectorAll('#issueList li:not([hidden])').length);
    assert.equal(await count(),5);
    await ui.evaluate(()=>{
      document.getElementById('navBrowser').click();
      const limit=document.getElementById('issueLimit');
      limit.value='3';limit.dispatchEvent(new Event('change'));
      document.getElementById('pinTasks').click();
      document.getElementById('navApply').click();
    });
    assert.equal(await count(),3);
    assert.equal(await ui.evaluate(()=>document.querySelector('.taskRow').dataset.task),ready.id);
    await ui.evaluate(()=>document.getElementById('showIssues').click());
    assert.equal(await count(),5);
    await ui.evaluate(()=>document.getElementById('showIssues').click());
    assert.equal(await count(),3);
    assert.equal(await text('taskTitle'),'申请 '+unscoped.id);
    await ui.evaluate(()=>{
      document.getElementById('navBrowser').click();
      document.getElementById('resetPreferences').click();
      document.getElementById('navApply').click();
    });
    assert.equal(await count(),5);
    assert.equal(await ui.evaluate(()=>document.querySelector('.taskRow').dataset.task),item.id);
    assert.equal(await ui.evaluate(()=>document.getElementById('showIssues').hidden),true);
    await screenshot('review-expanded.png',984,692);
    assert.equal(await unscoped.page.evaluate(()=>document.querySelectorAll('input:checked').length),0);
    assert.equal(await unscoped.page.evaluate(()=>!!window.sent),false);
    console.log('PASS workbench: list, search, filters, 10 tasks, keyboard and scroll restoration, real heading, reordered tasks, optional review, 24/27 → 25/27, one local month, no duplicate, reload, zero submissions.');
    const contact=await launch(contactForm+'<script>('+trackContactForm.toString()+')()</script>',
      {name:'欧阳星',phone:sample.phone,email:sample.email,resume:sample.resume},'/application/'+randomUUID());
    const before=await settled(contact.id);
    assert.deepEqual(before.questions,{filled:3,required:9},JSON.stringify([before.code,before.reasons,before.reviewItems]));
    assert.deepEqual(before.supplements.map(c=>c.key),['label:名','label:姓']);
    assert.deepEqual(before.supplements.map(c=>c.label),['名字（不含姓）','姓（复姓请完整填写）']);
    await reloadWorkbench();
    await select(contact.id);
    assert.equal(await text('requiredStat'),'3 / 9');
    assert.equal(await text('stage'),'还有 6 项需要处理');
    const actualLabels=()=>ui.evaluate(()=>[...document.querySelectorAll('#issueList strong')].map(node=>node.innerText));
    assert.deepEqual(await actualLabels(),privacyQuestions);
    await screenshot('contact-supplement.png',984,692);
    await ui.evaluate(()=>{
      for(const input of document.querySelectorAll('#supplements input')){
        input.value=input.closest('label').textContent.startsWith('姓')?'欧阳':'星';
        input.dispatchEvent(new Event('input'));
      }
      document.getElementById('applySupplements').click();
    });
    await until(async()=>(await state(contact.id)).questions?.filled===5);
    const after=await settled(contact.id);
    assert.deepEqual(after.questions,{filled:5,required:9});
    assert.deepEqual(after.reviewItems.map(c=>c.label),privacyQuestions);
    assert.equal(await text('stage'),'还有 4 项需要处理');
    assert.equal(await text('requiredStat'),'5 / 9');
    assert.deepEqual(await actualLabels(),privacyQuestions);
    assert.equal(await ui.evaluate(()=>document.getElementById('optionalReview').hidden),true);
    assert.doesNotMatch(await text('issueList'),/待核对项|local value|欧阳|@example/u);
    assert.equal((await ipc({action:'load',slot:0}))['label:姓'],undefined);
    assert.deepEqual(await contact.page.evaluate(()=>[window.uploads,window.checks,window.attempts]),[1,0,0]);
    await screenshot('contact-review.png',984,692);
    await screenshot('contact-review-760.png',760,600);
    console.log('PASS application contact form: 3/9 → 5/9 after temporary name parts, four separate consents, one upload and no submission.');

    const family=await launch(listing('星澜科技','算法工程师')+
      '<form onsubmit="window.sent=true;return false"><label>姓名<input required></label>'+
      '<fieldset><legend>母亲信息</legend><div><input required placeholder="姓"><input required placeholder="名"></div></fieldset>'+
      '<label><input type="checkbox" required>我确认以上信息真实</label><button>提交申请</button></form>',
      {name:'顾川','label:资料真实性声明':'同意'});
    const check=await settled(family.id);
    assert.deepEqual(check.questions,{filled:1,required:4});
    assert.ok(!check.supplements?.length);
    assert.equal(check.reviewItems.filter(c=>c.code==='FIELD_CONTEXT_REVIEW' && c.section==='母亲信息').length,2);
    assert.ok(check.reviewItems.some(c=>c.code==='DECLARATION_PENDING'));
    await reloadWorkbench();
    await select(family.id);
    assert.equal(await text('requiredStat'),'1 / 4');
    assert.equal(await text('stage'),'还有 2 项需要处理');
    assert.deepEqual(await actualLabels(),['姓','名']);
    assert.match(await text('issueList'),/母亲信息/u);
    assert.doesNotMatch(await text('issueList'),/顾川|local value|缺少可确认的答案/u);
    assert.match(await text('detail'),/再核对真实性声明/u);
    assert.deepEqual(await family.page.evaluate(()=>[...Array.from(document.querySelectorAll('fieldset input'),i=>i.value),
      document.querySelector('input[type=checkbox]').checked,!!window.sent]),['','',false,false]);
    await screenshot('family-review.png',984,692);
    console.log('PASS owner review: 1/4, two named family fields, no request for applicant details, no check or submission.');
  }finally{await discardSample(sample);}
}
