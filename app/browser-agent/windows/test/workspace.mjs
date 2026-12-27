import { clickTask } from './workbench.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir,readFile,rmdir,writeFile } from 'node:fs/promises';
import path from 'node:path';

// Drive the packaged WebView2, a disposable Chrome and local model. Never open an external job.
export async function checkWorkspace({root,ui,browser,servePage,listing,reloadWorkbench,until,screenshot,hold,pending,release,step,restart}){
  const request=payload=>ui.evaluate(p=>window.desk.request(p),payload);
  const tasks=async()=> (await request({action:'state'})).tasks;
  const click=async id=>{
    await ui.waitFor(id=>{
      const button=document.getElementById(id);
      return button && !button.disabled && button.getClientRects().length && !document.querySelector('main').inert;
    },id);
    await ui.evaluate(id=>document.getElementById(id).click(),id);
    await ui.waitFor(()=>!document.querySelector('main').inert);
  };
  const change=(id,value)=>ui.evaluate(({id,value})=>{
    const node=document.getElementById(id);
    node.value=value;
    node.dispatchEvent(new Event('input',{bubbles:true}));
    node.dispatchEvent(new Event('change',{bubbles:true}));
  },{id,value});
  const tab=title=>ui.evaluate(title=>[...document.querySelectorAll('#profileCategories button')].find(b=>b.textContent===title).click(),title);
  const count=selector=>ui.evaluate(s=>document.querySelectorAll(s).length,selector);
  const list=()=>request({action:'listArchive'});
  const full=async(name,width=1136)=>{
    await ui.cdp('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:false});
    try{
      const height=await ui.evaluate(()=>Math.ceil(document.documentElement.scrollHeight));
      await screenshot(name,width,height);
    }finally{await ui.cdp('Emulation.clearDeviceMetricsOverride');}
  };
  const profile={name:'示例同学',location:'杭州',phone:'00000000000','label:微信号':'synthetic-id',
    'label:姓':'示例','label:名':'同学','label:领英链接':'https://www.linkedin.com/in/fictional-fixture',
    'label:紧急联系人':'演练乙','label:求职偏好[0].可到岗时间':'2027-05','label:民族':'模拟选项',
    'label:家庭住址':'模拟住址','label:意向岗位':'后端开发','label:姓名补充':'演练说明',
    'label:教育经历[2].学校':'示例大学','label:教育经历[2].学历':'硕士',
    'label:教育经历[2].起止时间':'2024-09 至 2027-06','label:教育经历[2].专业':'软件工程',
    'label:教育经历[2].主修 / 相关课程（成绩单）':'数据结构\n计算机网络','label:教育经历[2].排名':'前 20%',
    'label:项目经历[1].项目名称':'文档检索服务','label:项目经历[1].角色 / 职务':'研发成员',
    'label:项目经历[1].项目描述':'搭建文档检索流程，按查询类型记录命中率并复查差异。\n补充导入失败时的数据恢复测试。',
    'label:项目经历[1].开始时间':'2025-09','label:项目经历[1].结束时间':'2026-03',
    'label:项目经历[1].团队规模':'3 人','label:项目经历[3].项目名称':'校园出行助手',
    'label:实习经历[1].公司名称':'云帆示例','label:实习经历[1].部门 / 团队':'产品技术部',
    'label:实习经历[1].地点':'广州','label:实习经历[1].起止时间':'2025-02 至 2025-06',
    'label:其他字段':'多行资料\n不会截断','label:自定义项目[3].原始标题':'保留结构',
    'label:资料真实性声明':'同意','label:语言能力[1].语言名称':'英语','label:竞赛获奖[1].时间':'2025-06',
    'label:作品信息[3].名称':'可视化示例','label:作品信息[3].链接':'https://example.test/demo'
  };
  await request({action:'save',slot:0,values:profile});
  await reloadWorkbench();
  assert.equal(await ui.evaluate(()=>document.querySelector('.local').textContent),'简历资料本地存储');
  assert.equal(await count('.local svg'),1);
  await click('navBrowser');
  assert.equal(await ui.evaluate(()=>document.getElementById('title').textContent),'设置');
  assert.equal(await ui.evaluate(()=>document.getElementById('useExistingChrome').checked),false);
  const note=()=>ui.evaluate(()=>document.getElementById('preferenceNote').textContent);
  assert.equal(await note(),'');
  const modeFile=path.join(root,'CareerDesk','browser.bin');
  await mkdir(modeFile);
  try{
    await click('useExistingChrome');
    assert.equal((await request({action:'state'})).useExistingChrome,false);
    assert.equal(await ui.evaluate(()=>document.getElementById('useExistingChrome').checked),false);
    assert.ok(await ui.evaluate(()=>document.getElementById('message').textContent.includes('保存失败')));
  }finally{await rmdir(modeFile);}
  await click('pinTasks');await click('pinTasks');
  assert.equal(await note(),'');
  await click('afterBrowser');await click('navBrowser');
  await screenshot('settings.png',984,692);
  await screenshot('settings-760.png',760,760);
  await screenshot('settings-200.png',492,346,2);
  await click('useExistingChrome');
  assert.ok(!(await readFile(modeFile)).includes(Buffer.from('useExistingChrome')));
  await screenshot('settings-enabled.png',1136,900);
  await click('pinTasks');
  await change('issueLimit','3');
  await change('logMode','live');
  await change('defaultArchive','table');
  await click('reduceMotion');
  await reloadWorkbench();
  const prefs=()=>ui.evaluate(()=>['pinTasks','issueLimit','logMode','defaultArchive','reduceMotion','useExistingChrome'].map(id=>{
    const n=document.getElementById(id);return n.type==='checkbox'?n.checked:n.value;
  }));
  assert.deepEqual(await prefs(),[false,'3','live','table',true,true]);
  assert.equal(await ui.evaluate(()=>getComputedStyle(document.querySelector('nav button')).transitionDuration),'0s');
  await click('navBrowser');await click('resetPreferences');
  assert.equal(await note(),'');
  assert.deepEqual(await prefs(),[true,'all','open','board',false,true]);
  await click('useExistingChrome');
  assert.equal((await request({action:'state'})).useExistingChrome,false);
  await click('navArchive');
  await ui.waitFor(()=>document.querySelector('.archiveEmpty button'));
  await screenshot('archive-empty.png',984,692);
  await ui.evaluate(()=>document.querySelector('.archiveEmpty button').click());
  await click('navProfile');
  step('profile fixed fields and source round trip');
  assert.deepEqual(await ui.evaluate(()=>[...document.querySelectorAll('#fields label')]
    .filter(label=>['姓','名','领英链接'].includes(label.querySelector('span')?.textContent))
    .map(label=>label.querySelector('input').value)),[profile['label:姓'],profile['label:名'],profile['label:领英链接']]);
  assert.equal(await count('#fields input[aria-label="字段名称"]'),0);
  assert.ok(!await ui.evaluate(()=>/切换长短文本|添加字段|移除/u.test(document.getElementById('fields').textContent)));
  await screenshot('profile-contact.png',984,692);
  await full('profile-contact-full.png');
  await screenshot('profile-contact-200.png',492,346,2);
  await tab('求职偏好');
  await screenshot('profile-job.png',984,692);
  await tab('教育经历');
  assert.deepEqual(await ui.evaluate(()=>{
    const rows=[...document.querySelectorAll('.profilePanel:not([hidden]) .recordEditor label span')].map(n=>n.textContent);
    return [rows.filter(n=>/学校$|学校名称/u.test(n)).length,rows.filter(n=>/起止时间|开始时间|结束时间/u.test(n)).length,
      rows.filter(n=>n.includes('课程')).length,rows.filter(n=>n.includes('学位')).length];
  }),[1,1,1,1]);
  await screenshot('education.png',984,692);
  await full('education-full.png');
  await tab('项目与成果');
  assert.ok(await ui.evaluate(()=>{
    const panel=document.querySelector('.profilePanel:not([hidden])');
    const rows=[...panel.querySelector('.recordList').querySelectorAll('.recordEditor')];
    return rows.length===2 && !rows[0].querySelector('.profileGrid').hidden && rows[1].querySelector('.profileGrid').hidden &&
      rows[0].querySelector('textarea').value.includes('\n') && rows[0].querySelector('input').value==='文档检索服务';
  }));
  await screenshot('projects.png',984,692);
  await full('projects-full.png');
  await screenshot('projects-760.png',760,800);
  await screenshot('projects-200.png',492,346,2);
  await click('save');
  assert.deepEqual(await request({action:'load',slot:0}),profile);
  await ui.evaluate(()=>{
    const panel=document.querySelector('.profilePanel:not([hidden])');
    panel.querySelector('.recordHeading button').click();
    const rows=panel.querySelectorAll('.recordEditor');
    rows[2].querySelector('input').value='新增项目';
  });
  await click('save');
  assert.deepEqual(await request({action:'load',slot:0}),{...profile,'label:项目经历[4].项目名称':'新增项目'});
  await ui.evaluate(()=>{
    const row=document.querySelector('.profilePanel:not([hidden]) .recordList .recordEditor:last-child');
    const confirm=window.confirm;
    try{
      let prompts=0;
      window.confirm=()=>++prompts===2;
      row.querySelector('.removeRecord').click();
      if(!row.isConnected)throw Error('Cancelling a deletion lost the project');
      row.querySelector('.removeRecord').click();
      if(row.isConnected || prompts!==2)throw Error('Expected two record confirmations');
    }finally{window.confirm=confirm;}
  });
  await click('save');
  assert.deepEqual(await request({action:'load',slot:0}),profile);
  await tab('工作与实习');
  await ui.evaluate(()=>{
    const panel=document.querySelector('.profilePanel:not([hidden])');
    panel.querySelector('.recordHeading button').click();
    const row=panel.querySelectorAll('.recordEditor')[1];
    row.querySelector('input').value='实习示例';
    row.querySelector('textarea').value='测试多行\n下一行';
  });
  await click('save');
  const edited=await request({action:'load',slot:0});
  assert.equal(edited['label:实习经历[2].公司名称'],'实习示例');
  assert.equal(edited['label:实习经历[2].工作内容'],'测试多行\n下一行');
  await change('slot','1');await ui.waitFor(()=>!document.querySelector('main').inert);
  await click('save');
  assert.deepEqual(await request({action:'load',slot:1}),{});
  assert.deepEqual(await request({action:'load',slot:0}),edited);
  console.log('PASS preferences, local footer, '+Object.keys(profile).length+'-field round trip, fixed fields, multiline, alias, repeated records and slot isolation');
  step('all record types and a large synthetic resume');
  const total=await ui.evaluate(()=>{
    for(const button of document.querySelectorAll('#fields .recordHeading button'))button.click();
    const inputs=[...document.querySelectorAll('#fields input:not([type=checkbox]),#fields textarea')];
    for(const [i,field] of inputs.entries()){
      field.value=field.tagName==='TEXTAREA'?'测试内容 '+i+'\n换行':'虚构字段 '+i;
    }
    return inputs.length;
  });
  await click('save');
  const large=await request({action:'load',slot:1});
  assert.ok(total>130);
  assert.equal(Object.keys(large).length,total);
  await reloadWorkbench();
  await click('navProfile');
  await change('slot','1');await ui.waitFor(()=>!document.querySelector('main').inert);
  await click('save');
  assert.deepEqual(await request({action:'load',slot:1}),large);
  assert.deepEqual(await request({action:'load',slot:0}),edited);
  await request({action:'save',slot:1,values:{}});
  console.log('PASS '+total+' populated controls across all supported record types survived a reload and second save');

  const launch=async(company,position,filled)=>{
    const page=await browser.tab('about:blank');
    const url='https://careerdesk-fixture.invalid/jobs/'+randomUUID()+'/apply?marker=private-marker';
    const html=listing(company,position)+'<form onsubmit="window.sent=true;return false"><label>姓名<input required '+(filled?'value="演练甲"':'')+'></label><button>提交申请</button></form>';
    await servePage(browser.cdp,page,url,html);
    const {id}=await request({action:'open',slot:0,values:{name:'演练甲'},url});
    return {id,page,url};
  };
  const closeDialog=()=>ui.waitFor(()=>!document.getElementById('entryDialog').open);
  const ready=await launch('云帆科技','平台研发工程师',true);
  await until(async()=>(await tasks()).find(t=>t.id===ready.id)?.progress.status==='review');
  hold();
  const processing=await launch('青禾智能','软件研发工程师',false);
  await until(async()=>pending());
  await reloadWorkbench();
  assert.ok(await ui.evaluate(()=>document.getElementById('monitor').checkVisibility()));
  await clickTask(ui,processing.id);
  step('delete running task');
  assert.equal((await tasks()).length,2);
  assert.equal((await tasks())[1].progress.status,'model_wait');
  assert.ok(await ui.evaluate(()=>!document.querySelector('#runPanel .taskDelete, #deleteTask')));
  await screenshot('running.png',984,692);
  await click('backToList');
  await screenshot('running-list.png',984,692);
  await clickTask(ui,processing.id,'delete');
  assert.equal(await ui.evaluate(()=>document.activeElement.id),'entryCancel');
  assert.match(await ui.evaluate(()=>document.getElementById('entryHelp').textContent),/青禾智能.*软件研发工程师.*简历 A/);
  await screenshot('delete-task.png',984,692);
  await click('entryCancel');
  assert.equal((await tasks()).length,2);
  await ui.evaluate(()=>document.querySelector('[data-filter=working]').click());
  assert.equal(await count('.taskEntry:not([hidden])'),1);
  await clickTask(ui,processing.id,'delete');
  await click('entryConfirm');
  await closeDialog();
  release();
  assert.deepEqual((await tasks()).map(t=>t.id),[ready.id]);
  assert.equal(await count('.taskRow'),1);
  assert.ok(await ui.evaluate(()=>document.getElementById('monitor').checkVisibility()));
  assert.ok(await ui.evaluate(()=>document.getElementById('noTasksFound').checkVisibility()));
  await click('clearFilters');
  assert.equal(await ui.evaluate(()=>document.querySelector('.taskRow strong').textContent),'平台研发工程师');
  await reloadWorkbench();
  assert.equal(await count('.taskRow'),1);
  assert.equal(await processing.page.evaluate(()=>document.querySelector('input').value),'');
  assert.equal(await processing.page.evaluate(()=>!!window.sent),false);
  assert.equal(await ready.page.evaluate(()=>document.querySelector('input').value),'演练甲');
  assert.equal((await list()).length,0);
  console.log('PASS cancelled deletion, removed one in-flight task, ignored stale model reply, kept both tabs and the other task');
  step('manual task archive');
  await clickTask(ui,ready.id);
  await click('archiveTask');
  await screenshot('archive-confirm.png',984,692);
  assert.deepEqual(await ui.evaluate(()=>['entryCompany','entryPosition','alreadyApplied'].map(id=>{
    const input=document.getElementById(id);return input.type==='checkbox'?input.checked:input.value;
  })),['云帆科技','平台研发工程师',false]);
  assert.equal(await ui.evaluate(()=>document.getElementById('entryForm').checkValidity()),false);
  assert.ok(await ui.evaluate(()=>document.getElementById('entryConfirm').disabled));
  await click('entryCancel');
  assert.equal((await tasks())[0].progress.status,'review');
  const file=path.join(root,'CareerDesk','archive.bin');
  await mkdir(file);
  try{
    await click('archiveTask');
    await change('entryLocation','上海');
    await change('entryDate','2026-05-25');
    await click('alreadyApplied');
    await click('entryConfirm');
    await ui.waitFor(()=>document.getElementById('entryError').textContent.includes('保留在工作台'));
    assert.equal((await tasks())[0].progress.status,'ended');
    assert.equal(await count('.taskRow'),1);
    assert.equal(await ui.evaluate(()=>document.getElementById('entryLocation').value),'上海');
  }finally{await rmdir(file);}
  await click('entryConfirm');
  await closeDialog();
  assert.equal((await tasks()).length,0);
  assert.equal(await count('.taskRow'),0);
  assert.equal(await ui.evaluate(()=>document.getElementById('newApplication').hidden),false);
  assert.equal(await ready.page.evaluate(()=>!!window.sent),false);
  const [stored]=await list();
  assert.equal(stored.stage,'applied');
  assert.equal(stored.host,'careerdesk-fixture.invalid');
  assert.equal(stored.location,'上海');
  assert.equal(stored.appliedOn,'2026-05-25');
  assert.doesNotMatch(JSON.stringify(stored),/private-marker|演练甲|values|taskId|https:|\/jobs/u);
  assert.ok(!(await readFile(file)).includes(Buffer.from(stored.company)));
  await click('navArchive');
  await ui.waitFor(()=>document.querySelector('.jobCard'));
  await click('addArchive');
  await change('entryCompany','青禾智能');
  await change('entryPosition','智能体应用工程师');
  await change('entryLocation','深圳');
  await change('entryDate','2026-05-24');
  await click('alreadyApplied');
  await click('entryConfirm');
  await closeDialog();
  await ui.waitFor(()=>document.querySelectorAll('.jobCard').length===2);
  await ui.evaluate(()=>document.querySelectorAll('.jobCard')[1].click());
  await change('entryStage','interview_2');
  await screenshot('archive-edit.png',1136,800);
  await click('entryConfirm');await closeDialog();
  await ui.waitFor(()=>document.querySelector('[data-tone=interview] .jobCard'));
  assert.equal((await list())[1].stage,'interview_2');
  await ui.evaluate(()=>document.querySelector('.jobCard').click());
  await request({action:'updateArchive',...stored,location:'上海市'});
  await change('entryLocation','北京');
  await click('entryConfirm');
  await ui.waitFor(()=>document.getElementById('entryError').textContent.includes('变更'));
  assert.equal((await list())[0].location,'上海市');
  await click('entryCancel');
  await request({action:'updateArchive',...(await list())[0],location:'上海'});
  console.log('PASS confirmation, failed write and retry, no candidate or URL data, encrypted archive, manual entry and stage edit');
  step('board, table, search and stage filters');
  const additional=[
    ['远山科技','数据分析师','广州','assessment'],
    ['木棉云','服务端研发工程师','杭州','interview_1'],
    ['南风设计','交互设计师','成都','offer'],
    ['松林软件','后端开发工程师','上海','applied'],
    ['青桐实验室','搜索算法工程师','北京','assessment'],
    ['北辰科技','平台工具开发工程师','武汉','rejected']
  ];
  for(const [i,[company,position,location,stage]] of additional.entries()){
    await request({action:'addArchive',confirmed:true,company,position,location,appliedOn:'2026-05-'+(23-i)});
    const entry=(await list()).find(r=>r.company===company);
    if(stage!=='applied')await request({action:'updateArchive',...entry,stage});
  }
  await click('navArchive');
  await ui.waitFor(()=>document.querySelectorAll('.jobCard').length===8);
  assert.equal(await count('.boardColumn'),4);
  await screenshot('board.png',1440,900);
  await screenshot('board-default.png',984,692);
  await screenshot('board-1136.png',1136,800);
  await screenshot('board-760.png',760,800);
  await screenshot('board-200.png',492,346,2);
  await click('tableView');
  assert.equal(await count('.archiveTable tbody tr'),8);
  await screenshot('table-default.png',984,692);
  await screenshot('table.png',1280,830);
  await screenshot('table-760.png',760,720);
  await screenshot('table-200.png',492,346,2);
  await screenshot('table-small.png',390,640);
  await change('archiveQuery','上海');
  assert.equal(await count('.archiveTable tbody tr'),2);
  await change('archiveFilter','offer');
  assert.equal(await count('.archiveEmpty button'),1);
  await ui.evaluate(()=>document.querySelector('.archiveEmpty button').click());
  assert.equal(await count('.archiveTable tbody tr'),8);
  await change('archiveFilter','interview_2');
  assert.equal(await count('.archiveTable tbody tr'),1);
  await click('boardView');
  assert.equal(await count('.jobCard'),1);
  await ui.evaluate(()=>document.querySelector('.jobCard').click());
  await click('deleteArchive');await click('entryCancel');
  assert.equal((await list()).length,8);
  await click('deleteArchive');await click('entryConfirm');await closeDialog();
  assert.equal((await list()).length,7);
  const long={action:'addArchive',confirmed:true,company:'新材料与信息服务集团有限责任公司研发中心'.repeat(4),
    position:'计算机视觉研发工程师（面向多模态图像检索与分析方向）'.repeat(4),location:'中国 · 地区'.repeat(7),appliedOn:'2026-05-26'};
  await request(long);
  await click('navArchive');await ui.waitFor(()=>document.querySelectorAll('.jobCard').length===8);
  await screenshot('board-long.png',1136,800);
  await click('tableView');await screenshot('table-long.png',760,720);
  const extra=(await list())[0];
  await request({action:'deleteArchive',id:extra.id,revision:extra.revision});
  step('archive read failure');
  const backup=await readFile(file);
  try{
    await writeFile(file,'synthetic unreadable archive');
    await click('navArchive');
    await ui.waitFor(()=>document.getElementById('archiveCount').textContent==='读取失败');
    assert.equal(await count('.archiveEmpty button'),1);
    const failed=await ui.evaluate(async payload=>{
      try{await window.desk.request(payload);return false;}catch{return true;}
    },long);
    assert.ok(failed);
    assert.equal(await readFile(file,'utf8'),'synthetic unreadable archive');
  }finally{await writeFile(file,backup);}
  await ui.evaluate(()=>document.querySelector('.archiveEmpty button').click());
  await ui.waitFor(()=>document.querySelectorAll('.jobCard').length===7);
  console.log('PASS stale update rejected, unreadable local archive protected and successfully reloaded');
  await click('navBrowser');await change('defaultArchive','table');await click('useExistingChrome');
  step('real process restart');
  ui=await restart();
  assert.deepEqual(await prefs(),[true,'all','open','table',false,true]);
  assert.equal((await request({action:'state'})).useExistingChrome,true);
  assert.equal(await ui.evaluate(()=>document.getElementById('browserHint').hidden),false);
  assert.equal(await count('.taskRow'),0);
  await click('navArchive');
  await ui.waitFor(()=>document.querySelectorAll('.archiveTable tbody tr').length===7);
  assert.equal(await count('.jobCard'),0);
  assert.equal(await count('.taskRow'),0);
  assert.equal(await ready.page.evaluate(()=>!!window.sent),false);
  assert.equal(await processing.page.evaluate(()=>document.querySelector('input').value),'');
  await click('navBrowser');await click('useExistingChrome');
  ui=await restart();
  assert.deepEqual(await prefs(),[true,'all','open','table',false,false]);
  assert.equal((await request({action:'state'})).useExistingChrome,false);
  assert.equal(await ui.evaluate(()=>document.getElementById('browserHint').hidden),true);
  await writeFile(modeFile,'unreadable test value');
  ui=await restart();
  assert.equal((await request({action:'state'})).useExistingChrome,false);
  assert.ok(await ui.evaluate(()=>document.getElementById('message').textContent.includes('未能读取浏览器设置')));
  assert.equal((await list()).length,7);
  console.log('PASS both views, search, status filter, cancel and delete, Chrome on and off across full restarts, safe fallback, zero submissions');
}
