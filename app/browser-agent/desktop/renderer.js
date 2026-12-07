'use strict';
const $=id=>document.getElementById(id);
const labels={name:'姓名',phone:'手机号码',email:'电子邮箱',city:'意向城市',location:'现居地',school:'学校名称',degree:'最高学历',major:'专业',education:'教育经历',experience:'实习经历',projects:'项目经历',summary:'自我介绍',available:'可到岗日期',resume:'简历附件'};
let slot=0, active=false, fileSession=false, busy=false;
Object.assign(labels,{photo:'证件照附件',transcript:'成绩单',englishResume:'英文简历'});
let selectedId=null;
const tasks=new Map(), earlyEvents=new Map();
const stages={idle:'尚未开始',opening:'正在打开 Chrome',filling:'正在填写',waiting:'识别页面中',entering:'进入申请表',login_required:'请在 Chrome 登录',review:'等待人工复核',needs_review:'有待核对的项目',stopped:'填写已暂停',ended:'会话已结束'};
const request=(action,extra={})=>window.desk.request({action,slot,taskId:selectedId,...extra});
function message(text){$('message').textContent=text;}
function row(key,value){
  const line=document.createElement('div');line.className='fact';
  const name=document.createElement('input');const standard=Object.hasOwn(labels,key);
  name.value=standard?labels[key]:key.slice(6);name.readOnly=standard;name.setAttribute('aria-label','字段名称');name.placeholder='字段名称';
  const answer=document.createElement('input');answer.value=value;answer.setAttribute('aria-label',name.value || '字段值');answer.placeholder='填写资料值';
  if(standard)line.dataset.key=key;
  line.append(name,answer);$('fields').append(line);
}
function display(values){
  $('fields').replaceChildren();
  for(const key of Object.keys(labels))row(key,values[key]||'');
  for(const [key,value] of Object.entries(values))if(key.startsWith('label:'))row(key,value);
  count(values);
}
function values(){
  const result=Object.create(null);
  for(const line of $('fields').children){
    const [name,input]=line.children;
    if(!input.value.trim())continue;
    const key=line.dataset.key || 'label:'+name.value.trim();
    if(key==='label:' || Object.hasOwn(result,key))throw Error('请补全字段名，并合并同名字段。');
    result[key]=input.value.trim();
  }
  return result;
}
function count(data){$('profileName').textContent=Object.keys(data).length+' 个已录入字段';$('coverage').textContent=data.resume?'已指定简历附件':'尚未指定简历附件';}
function view(profile){
  $('models').hidden=true;$('navModel').removeAttribute('aria-current');
  (profile?$('profileSlot'):$('applySlot')).append($('slot').parentElement);
  $('apply').hidden=profile;$('profile').hidden=!profile;
  $('title').textContent=profile?'我的资料':'申请工作台';
  $('navApply').toggleAttribute('aria-current',!profile);$('navProfile').toggleAttribute('aria-current',profile);message('');
}
function progress(event){
  const status=event.status;
  active=!['idle','ended'].includes(status) && !event.ended;
  $('stage').textContent=stages[status] || '处理中';
  $('taskTitle').textContent=active?(status==='login_required'?'在 Chrome 中完成登录':status==='review'?'字段已核对，等待复核':status==='needs_review'?'请核对申请表':'正在处理本次申请'):selectedId?'本次申请已结束':'填写一份新申请';
  $('taskHelp').textContent=active?(status==='login_required'?'验证完成后，软件会继续识别并填写表单。':'切换到申请窗口，可以查看当前页面和草稿内容。'):'粘贴岗位或申请表链接，在系统 Chrome 中填写草稿。';
  $('open').hidden=active;$('focus').hidden=!active;
  const explanations={idle:'启动后可在这里查看填写进度。',opening:'正在启动系统 Chrome。',entering:'正在打开职位详情中的申请入口。',login_required:'请在软件打开的 Chrome 窗口完成验证。',ended:'可以开始下一份申请。'};
  const reasons={TAB_CLOSED:'对应的 Chrome 标签页已关闭',PROFILE_CHANGED:'当前申请只能补充缺少的资料',CHROME_MISSING:'未找到系统 Chrome',MISSING_VALUE:'缺少必填资料',UNMAPPED_FIELD:'字段需要确认',AMBIGUOUS_FIELD:'字段重名',DRAFT_REVIEW:'需要核对草稿保存状态',NEXT_STEP_REVIEW:'下一步需人工核对',ATTACHMENT_REVIEW:'需要核对附件',SENSITIVE_VALUE_CONFLICT:'已有个人信息与本次资料冲突',PAGE_CHANGED:'请核对公司、岗位和页面地址',SESSION_FAILED:'请检查 Chrome 是否已被另一个会话占用',ENTRY_REVIEW:'申请入口的结果尚未确认'};
  Object.assign(reasons,{AGENT_REVIEW:'仍有项目需要人工核对',MODEL_CONNECTION:'无法连接模型服务，请检查模型服务页和系统代理',MODEL_FORMAT:'模型未返回所需的动作格式',AGENT_NO_PROGRESS:'连续操作没有进展',AGENT_LIMIT:'已达到本轮操作上限',EXISTING_VALUE_REVIEW:'已有字段与资料不同',CONTROL_OBSCURED:'控件被其他界面遮挡',FACT_REVIEW:'动作没有对应的资料依据',ACTION_REVIEW:'此动作需要人工处理',ATTACHMENT_PURPOSE:'上传控件用途不明确',ATTACHMENT_SCOPE:'无法区分当前申请附件与简历库',ATTACHMENT_REPLACEMENT:'现有附件缺少可验证的替换操作',UPLOAD_UNVERIFIED:'上传后未核实唯一文件卡片',ATTACHMENT_MISSING:'所选资料的附件文件缺失',VALUE_VERIFICATION_FAILED:'字段写入后未能回读确认'});
  $('detail').textContent=event.info || explanations[status] || (Number.isInteger(event.written)?'本轮写入 '+event.written+' 个字段，回读匹配 '+event.verified+' 个字段。':'')+
    (event.reasons||[event.code].filter(Boolean)).map(reason=>reasons[reason]||reason).join('、');
  const receipts={confirmed:'站点已提示草稿保存成功。',failed:'站点报告草稿保存失败，请保留当前页面。',unconfirmed:'未确认草稿已保存，请保留当前页面。'};
  $('receipt').textContent=receipts[event.draft] || '';
  $('receipt').hidden=!$('receipt').textContent;
  if(event.missingLabels)for(const label of event.missingLabels){
    if(![...$('fields').children].some(line=>line.firstChild.value===label))row('label:'+label,'');
  }
  $('engine').disabled=!!selectedId;
  $('slot').disabled=!!selectedId || fileSession;$('url').disabled=!!selectedId;
  $('open').disabled=active;$('end').hidden=!active;$('retry').hidden=!active || !['needs_review','stopped','waiting','review'].includes(status);
  $('import').disabled=active || fileSession;
}
async function run(operation){
  if(busy)return;busy=true;
  document.querySelector('main').inert=true;
  try{message('');await operation();}catch(error){message(error.message.replace(/^Error invoking remote method 'desk': Error: /,''));}finally{busy=false;document.querySelector('main').inert=false;}
}
$('navApply').onclick=()=>view(false);$('manage').onclick=$('navProfile').onclick=()=>view(true);
$('add').onclick=()=>{row('label:','');$('fields').lastChild.firstChild.focus();};
$('slot').onchange=()=>run(async()=>{
  const next=Number($('slot').value);$('slot').value=String(slot);
  const old=values();await request('save',{values:old});
  const data=await window.desk.request({action:'load',slot:next});
  slot=next;$('slot').value=String(next);display(data);
});
$('import').onclick=()=>run(async()=>{const data=await request('import');if(data && (!Object.keys(values()).length || confirm('将替换界面中的资料字段。继续导入？'))){display(data);message('已导入，保存后写入当前资料版本。');}});
$('attach').onclick=()=>run(async()=>{const file=await request('attachment');if(file)$('fields').querySelector('[data-key=resume]').lastChild.value=file;});
$('save').onclick=()=>run(async()=>{const data=values();await request('save',{values:data});count(data);message(fileSession?'本次会话资料已更新。':'资料已加密保存在本机。');});
function monitor(){
  $('monitor').hidden=!tasks.size;
  $('monitorCount').textContent=[...tasks.values()].filter(t=>t.progress.status!=='ended' && !t.progress.ended).length+' 个进行中';
  const rows=[];
  for(const task of tasks.values()){
    const url=new URL(task.url), event=task.progress;
    const button=document.createElement('button');button.type='button';button.className='taskRow';
    button.setAttribute('aria-pressed',String(task.id===selectedId));button.dataset.task=task.id;
    const title=document.createElement('strong');title.textContent='标签页 '+task.id+' · '+url.hostname;
    const detail=document.createElement('small');detail.textContent=[task.engine==='agent-browser'?'Vercel agent-browser':'Browser Use',url.pathname,task.slot===0?'AI / Agent':'央企科技 / 金融科技'].join(' · ');
    const state=document.createElement('span');state.className='taskState';state.textContent=stages[event.status] || '处理中';
    if(Number.isInteger(event.verified))state.textContent+=' · 已核对 '+event.verified+' 项';
    button.append(title,detail,state);button.onclick=()=>run(async()=>{remember();select(task);});
    rows.push(button);
  }
  $('taskList').replaceChildren(...rows);
}
function remember(){
  if(selectedId)tasks.get(selectedId).edits=values();
}
function select(task){
  selectedId=task.id;$('engine').value=task.engine || 'browser-use';slot=task.slot;$('slot').value=String(slot);$('url').value=task.url;
  display(task.edits || task.values);progress(task.progress);monitor();
  $('open').hidden=true;
}
$('newTask').onclick=()=>run(async()=>{
  remember();const data=await request('load');selectedId=null;
  $('url').value='';display(data);progress({status:'idle'});monitor();$('url').focus();
});
async function open(){
  const data=values();
  const task=await request('open',{values:data,url:$('url').value.trim(),engine:$('engine').value});
  if(earlyEvents.has(task.id)){task.progress=earlyEvents.get(task.id);earlyEvents.delete(task.id);}
  tasks.set(task.id,task);select(task);
}
$('open').onclick=()=>run(open);
$('focus').onclick=()=>run(()=>request('focus'));
$('end').onclick=()=>run(()=>request('end'));
$('retry').onclick=()=>run(async()=>{const data=values();await request('retry',{values:data});});
window.desk.progress(event=>{
  const task=tasks.get(event.taskId);
  if(!task){earlyEvents.set(event.taskId,event);return;}
  task.progress=event;
  if(selectedId===task.id){progress(event);$('open').hidden=true;}
  monitor();
});
run(async()=>{
  const state=await request('state');fileSession=state.fileSession;
  if(fileSession){$('url').value=state.url;$('slot').parentElement.hidden=true;}
  for(const task of state.tasks){
    if(earlyEvents.has(task.id)){task.progress=earlyEvents.get(task.id);earlyEvents.delete(task.id);}
    tasks.set(task.id,task);
  }
  if(tasks.size)select([...tasks.values()].at(-1));
  else{display(await request('load'));progress({status:'idle'});if(fileSession)await open();}
});
async function loadModel(provider){
  const m=await request('models',{provider});$('provider').value=m.provider;$('endpoint').value=m.endpoint;
  $('format').value=m.format;$('modelName').value=m.model;$('modelKey').value='';
  $('modelKey').placeholder=m.hasKey?'密钥已保存在本机，留空沿用':'输入服务密钥';
}
$('navModel').onclick=()=>run(async()=>{
  $('apply').hidden=true;$('profile').hidden=true;$('models').hidden=false;$('title').textContent='模型服务';
  $('navModel').setAttribute('aria-current','page');$('navApply').removeAttribute('aria-current');$('navProfile').removeAttribute('aria-current');
  $('applySlot').append($('slot').parentElement);await loadModel();
});
$('provider').onchange=()=>run(()=>loadModel($('provider').value));
for(const action of ['saveModel','testModel'])$(action).onclick=()=>run(async()=>{
  await request(action,{provider:$('provider').value,format:$('format').value,model:$('modelName').value,
    endpoint:$('endpoint').value,key:$('modelKey').value});
  if(action==='saveModel')await loadModel();message(action==='saveModel'?'模型配置已加密保存在本机。':'模型连接成功。');
});
