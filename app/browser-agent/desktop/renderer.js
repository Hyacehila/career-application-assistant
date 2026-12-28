'use strict';
const $=id=>document.getElementById(id);
let slot=0, active=false, fileSession=false, busy=false;
let useExistingChrome=false;
let composing=false,listScroll=0;
let selectedId=null,modelReady=false,profileReady=false,checkSetup=false;
const slotName=index=>index===0?'简历 A':'简历 B';
const tasks=new Map(), earlyEvents=new Map();
const modelErrors={
  MODEL_EFFORT_UNSUPPORTED:'此端点不支持 low 思考强度。使用 OpenAI 接口时，可将请求格式改为“OpenAI 兼容（基础参数）”。',
  MODEL_HTTP_401:'密钥验证失败，请检查当前服务和密钥。',
  MODEL_HTTP_403:'没有访问该模型的权限，请检查服务授权。',
  MODEL_HTTP_404:'未找到模型或端点，请核对模型名称和完整 URL。',
  MODEL_CONNECTION:'无法连接模型服务，请检查端点和系统代理。',
  MODEL_FORMAT:'模型没有返回所需的 JSON，请核对模型名称和请求格式。',
  MODEL_RATE_LIMIT:'模型服务请求受限（HTTP 429），请稍后重试。',
  MODEL_QUOTA_EXHAUSTED:'模型服务额度已耗尽，请在服务商处核对额度。'
};
const stages={idle:'尚未开始',opening:'正在打开 Chrome',loading_page:'正在加载申请页',checking_login:'正在检查登录状态',model_wait:'等待模型响应',filling:'正在填写',waiting:'识别页面中',entering:'进入申请表',login_required:'请在 Chrome 登录',review:'等待人工复核',needs_review:'有待核对的项目',pausing:'正在暂停',paused:'已暂停填写',stopped:'填写已暂停',ended:'会话已结束'};
stages.connecting='等待 Chrome 授权';
const request=(action,extra={})=>{
  const current=['retry','pause','end','focus','confirmLogin'].includes(action)?tasks.get(selectedId):undefined;
  return window.desk.request({action,slot:current?.slot??slot,taskId:current?.id,...extra});
};
const profileEditor=profileEditing.createProfileEditor($('fields'),$('profileCategories'),kind=>request('attachment',{kind}));
const archive=createArchive(request,message);
const preferences=createPreferences(()=>{
  monitor();
  toggleIssues(false);
  setActivityMode(tasks.get(selectedId)?.progress || {status:'idle'});
});
function message(text){
  $('message').textContent=$('profile').hidden?text:'';
  if(text && $('profile').hidden)$('message').scrollIntoView({block:'nearest'});
  $('profileStatus').textContent=$('profile').hidden?'':text;
}
function display(values){
  profileEditor.render(values);
  $('profileNext').hidden=true;
  count(values);
}
function values(){return profileEditor.values();}
function launchState(){
  $('open').querySelector('span').textContent=!modelReady?'连接模型服务':!profileReady?'添加个人资料':
    useExistingChrome?'接管已有标签页并填写':'打开 Chrome 并填写';
  $('browserHint').hidden=!useExistingChrome;
  $('useExistingChrome').checked=useExistingChrome;
  $('browserModeInfo').textContent=useExistingChrome?'开始填写时向主 Chrome 请求授权。关闭后会暂停接管。':'当前使用独立 Chrome。开启后可填写已打开的申请页。';
  $('url').placeholder=useExistingChrome?'粘贴已打开的申请表完整 https:// 地址':'粘贴职位详情页或申请表的 https:// 链接';
  $('gettingStarted').hidden=fileSession || profileReady || modelReady;
  $('manage').classList.toggle('ready',profileReady);
  $('quickModel').classList.toggle('ready',modelReady);
}
function count(data){
  const size=Object.keys(data).length-(fileSession?0:profileEditor.hiddenKeys().length);
  profileReady=size>0;
  $('profileName').textContent=size?size+' 个已录入字段':'添加个人资料';
  $('profileName').dataset.loaded='true';
  $('coverage').textContent=data.resume?'已指定简历附件':size?'尚未选择简历附件':'手动录入或导入简历';
  launchState();
}
async function updateModel(){
  const config=await request('models');
  modelReady=config.configured;
  $('activeModel').textContent=modelReady?(config.model==='gpt-6-luna'?'GPT-6 Luna':config.model):'连接模型';
  $('modelHint').textContent=modelReady?'已配置 · 点击编辑':'选择服务预设或自定义端点';
  launchState();
}
function updateTime(){
  const task=tasks.get(selectedId);
  if(!task?.startedAt)return;
  const seconds=Math.max(0,Math.floor(((task.progress.finishedAt||Date.now())-task.startedAt)/1000));
  $('timeStat').textContent=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
}
setInterval(updateTime,1000);
function tone(event){
  return event.status==='ended' || event.ended?'ended':needsAction(event)?'attention':
    ['review','needs_review'].includes(event.status)?'ready':['paused','pausing'].includes(event.status)?'paused':'working';
}
function syncWorkspace(){
  const away=$('apply').hidden;
  const detail=tasks.has(selectedId);
  const list=tasks.size>0 && !detail && !composing;
  $('monitor').hidden=!list;
  $('runPanel').hidden=!detail;
  $('newApplication').hidden=detail || list;
  $('backToList').hidden=away || !tasks.size || list;
  $('title').hidden=!$('backToList').hidden;
  $('newTask').hidden=away || (!list && !detail) || fileSession;
  $('newTask').classList.toggle('primary',list);
  $('profileScope').hidden=!tasks.size || fileSession;
}
function taskName(task){
  if(task.practice)return {title:'自动检查',subtitle:'模拟申请',source:'虚构资料与模拟页面'};
  const {company,position}=task.progress.job || {};
  const host=new URL(task.url).hostname;
  const fallback='申请 '+task.id;
  return {
    title:position || company || fallback,
    subtitle:company && position?company:host+(company?' · '+fallback:''),
    source:[company && position?company:host,slotName(task.slot),task.useExisting?'主 Chrome':'独立 Chrome'].join(' · ')
  };
}

// Only a completed scan can identify outstanding questions. In particular,
// coverage.missing while paused, logging in or reconnecting is not a to-do list.
function reviewPlan(event){
  const complete=event.status==='needs_review';
  const local=complete?(event.supplements?.length||0)+(event.attachments?.length||0):0;
  const fields=complete || event.status==='stopped'?event.reviewItems||[]:[];
  const browser=[],optional=[];
  let pendingTruth;
  for(const field of fields){
    if(field.code==='DECLARATION_PENDING'){pendingTruth=field;continue;}
    const blocking=field.required || event.status==='stopped' ||
      /^(?:PHONE_.*CONFLICT|SENSITIVE_VALUE_CONFLICT|FIELD_CONTEXT_REVIEW|FORM_VALIDATION|DECLARATION_REVIEW|ATTACHMENT_.*|UPLOAD_UNVERIFIED|VALUE_VERIFICATION_FAILED)$/u.test(field.code);
    (blocking?browser:optional).push(field);
  }
  if(pendingTruth && !browser.length && !local){
    browser.push(pendingTruth);pendingTruth=undefined;
  }
  return {local,browser,optional,pendingTruth,count:local+browser.length};
}
function needsAction(event){
  if(event.ended || event.status==='ended')return false;
  if(['login_required','stopped'].includes(event.status))return true;
  return event.status==='needs_review' && !onlyOptional(event,reviewPlan(event));
}
function onlyOptional(event,plan){
  const questions=event.questions || event.coverage;
  return plan.optional.length>0 && !plan.count && questions?.filled===questions?.required &&
    !event.reasons?.some(code=>attentionCodes.has(code));
}
const attentionCodes=new Set(['DRAFT_REVIEW','NEXT_STEP_REVIEW','FRAME_REVIEW','INCOMPLETE_SCAN','AGENT_LIMIT',
  'NO_VERIFIED_FIELDS','EXTRA_EXPERIENCE_ROWS','EXPERIENCE_ORDER_REVIEW','RECORD_ORDER_REVIEW','UNMAPPED_SECTION']);
function priority(task){
  const e=task.progress;
  if(e.ended || e.status==='ended')return 4;
  if(needsAction(e))return 0;
  if(e.status==='paused')return 1;
  return tone(e)==='working'?2:3;
}
function taskStatus(event){
  const status=event.status;
  if(event.practiceScore && ['review','needs_review'].includes(status))return status==='review'?'检查通过':'待核对';
  if(status==='stopped'){
    if(event.reviewItems?.length)return '需核对 '+event.reviewItems.length+' 项';
    if(event.code?.startsWith('MODEL_'))return '需检查模型';
    return ({TAB_CLOSED:'标签页已关闭',CHROME_DISCONNECTED:'Chrome 已断开'})[event.code] || '操作中断';
  }
  if(status==='needs_review'){
    const plan=reviewPlan(event);
    if(plan.count)return (plan.local===plan.count?'待补充 ':'需处理 ')+plan.count+' 项';
    return onlyOptional(event,plan)?'待复核':'需查看';
  }
  return ({review:'待复核',login_required:'等待登录',connecting:'等待授权',paused:'已暂停',ended:'已结束',
    model_wait:'等待模型',filling:'填写中',waiting:'识别中',loading_page:'加载中'})[status] || stages[status] || '处理中';
}
function issueText(field,reasons){
  const hints={
    SENSITIVE_VALUE_CONFLICT:'网页已有个人信息，未能确认与资料一致。请核对后再继续。',
    FIELD_CONTEXT_REVIEW:field.present?'请核对已有内容是否填对了对象。':'请核对填写对象，在网页上补全这一项。',
    EXISTING_VALUE_REVIEW:field.present?'未能确认网页内容与资料一致。请核对当前值。':'请核对该字段的已有选项或关联日期。',
    FORM_VALIDATION:'未通过网页校验，请按页面提示修改。',
    OPTION_AMBIGUOUS:'多个选项都可能匹配，请手动选择。',
    PICKER_PATH_REVIEW:'无法确定上下级选项，请手动选择完整路径。',
    DECLARATION_REVIEW:'请阅读页面说明，由你决定是否勾选。',
    DECLARATION_PENDING:'请先核对表单内容，再继续填写以复查真实性声明。',
    FACT_REVIEW:'无法确定应使用哪条资料，请核对并填写。',
    MISSING_VALUE:'缺少可确认的答案，请在网页上补充。',
    UNFINISHED_FACT:field.present?'部分选项尚未确认，请核对是否选全。':'有对应资料，但未能写入，请手动补充。',
    VALUE_VERIFICATION_FAILED:'写入后未能确认网页已保留，请检查该项。',
    EXPLORATION_REVIEW:field.present?'页面已有内容，请核对填写结果。':'未能确认该项的填写结果，请到网页查看。'
  };
  return hints[field.code] || reasons[field.code] || '请在网页上核对该项。';
}
function issueRow(field,reasons,previous){
  const row=document.createElement('li');
  const line=document.createElement('div'),name=document.createElement('strong'),state=document.createElement('span');
  const hint=document.createElement('p');
  const section=(field.section||'').replace(/^(.+)\s+(\d+)$/u,'$1 · 第 $2 条');
  name.textContent=field.label;
  line.append(name);
  if(section || field.option){
    const context=document.createElement('small');
    context.textContent=field.option?'“'+field.option+'”':section;
    line.append(context);
  }
  state.textContent=field.code==='FORM_VALIDATION'?'校验失败':field.present?'已有内容':
    field.code==='DECLARATION_REVIEW'?'待确认':field.code==='DECLARATION_PENDING'?'待复查':field.code==='VALUE_VERIFICATION_FAILED' ||
    field.code==='UNMAPPED_SECTION' || field.code==='EXPLORATION_REVIEW' || field.code==='FIELD_CONTEXT_REVIEW' || field.code==='ATTACHMENT_SCOPE'?'待核对':'未填写';
  state.className='issueState';
  hint.textContent=issueText(field,reasons);
  row.append(line,state);
  if(field.code!=='DECLARATION_REVIEW' || previous?.code!==field.code)row.append(hint);
  return row;
}
function toggleIssues(expanded){
  const rows=$('issueList').children;
  const limit=preferences.issueLimit==='all'?rows.length:Number(preferences.issueLimit);
  for(let i=0;i<rows.length;i++)rows[i].hidden=i>=limit && !expanded;
  $('showIssues').hidden=rows.length<=limit;
  $('showIssues').setAttribute('aria-expanded',String(expanded));
  $('showIssues').textContent=expanded?'收起':'查看其余 '+Math.max(0,rows.length-limit)+' 项';
}
$('showIssues').onclick=()=>toggleIssues($('showIssues').getAttribute('aria-expanded')!=='true');
function showReview(plan,event,reasons){
  const {browser,optional,local}=plan;
  $('taskReview').hidden=!plan.count && !optional.length;
  $('browserReview').hidden=!browser.length;
  $('issueList').replaceChildren(...browser.map((item,i)=>issueRow(item,reasons,browser[i-1])));
  toggleIssues(false);
  if($('optionalReview').hidden && optional.length)$('optionalReview').open=true;
  $('optionalReview').hidden=!optional.length;
  $('optionalTitle').textContent='选填项建议核对（'+optional.length+'）';
  $('optionalList').replaceChildren(...optional.map(item=>issueRow(item,reasons)));
  $('localReview').hidden=!local;
  $('jumpSupplement').hidden=local<3;
  $('applySupplements').hidden=!local;
  showSupplements(event.supplements || [],event.attachments || []);
}
function showPage(page){
  if(!$('profile').hidden && page!=='profile')count(values());
  if(!$('models').hidden){
    ++modelLoad;
    savedTarget=null;
    clearKey();
  }
  (page==='profile'?$('profileContext'):$('applySlot')).append($('slot').parentElement);
  for(const [panel,id] of [['apply','navApply'],['profile','navProfile'],['archive','navArchive'],['models','navModel'],['browserSettings','navBrowser']]){
    $(panel).hidden=panel!==page;
    if(panel===page){
      $(id).setAttribute('aria-current','page');
      $('title').textContent=$(id).textContent.trim();
    }else $(id).removeAttribute('aria-current');
  }
  $('addArchive').hidden=page!=='archive';
  syncWorkspace();message('');window.scrollTo(0,0);
}
function setActivityMode(event){
  const live=tone(event)==='working';
  const mode=[selectedId,preferences.logMode,live].join('-');
  if($('activity').dataset.mode!==mode){
    $('activity').dataset.mode=mode;
    $('activity').open=preferences.logMode==='open' || preferences.logMode==='live' && live;
  }
}
function progress(event){
  const status=event.status;
  const disconnected=['TAB_CLOSED','CHROME_DISCONNECTED'].includes(event.code);
  active=!['idle','ended'].includes(status) && !event.ended;
  $('stage').textContent=stages[status] || '处理中';
  const task=tasks.get(selectedId);
  $('runPanel').dataset.task=task?.id??'';
  if(task){
    $('runPanel').dataset.tone=tone(event);
    const name=taskName(task);
    $('taskTitle').textContent=name.title;
    $('taskHelp').textContent=name.source+(task.useExisting && (event.released || status==='ended')?' · 已释放':'');
  }
  $('open').hidden=!!task;$('focus').hidden=!!task?.useExisting || !active || disconnected || status==='opening';
  syncWorkspace();
  const explanations={idle:'启动后可在这里查看填写进度。',opening:'正在启动系统 Chrome。',entering:'正在打开职位详情中的申请入口。',login_required:'请在软件打开的 Chrome 窗口完成验证。',ended:'自动填写已结束。可在保留的 Chrome 标签页继续复核。'};
  Object.assign(explanations,{loading_page:'已打开 Chrome 标签页，正在加载招聘网站。',checking_login:'正在重新读取当前标签页。'});
  const reasons={TAB_CLOSED:'申请标签页已关闭。可以重新打开此申请。',CHROME_DISCONNECTED:'Chrome 已断开。可以重新打开此申请。',PROFILE_CHANGED:'当前申请只能补充缺少的资料',CHROME_MISSING:'未找到系统 Chrome',MISSING_VALUE:'缺少必填资料',UNMAPPED_FIELD:'字段需要确认',AMBIGUOUS_FIELD:'字段重名',DRAFT_REVIEW:'需要核对草稿保存状态',NEXT_STEP_REVIEW:'下一步需人工核对',ATTACHMENT_REVIEW:'需要核对附件',SENSITIVE_VALUE_CONFLICT:'有个人信息未能核对，已保留网页原值',PAGE_CHANGED:'请核对公司、岗位和页面地址',SESSION_FAILED:'请检查 Chrome 是否已被另一个会话占用',ENTRY_REVIEW:'申请入口的结果尚未确认'};
  Object.assign(reasons,{EXPLORATION_REVIEW:'部分控件还需复核，请查看待核对项',FRAME_REVIEW:'另一个网站的内嵌表单需在 Chrome 中核对',INCOMPLETE_SCAN:'表单过长或嵌套过深，请核对剩余区域'});
  Object.assign(reasons,{AGENT_REVIEW:'仍有项目需要人工核对',MODEL_CONNECTION:'无法连接模型服务，请检查模型服务页和系统代理',MODEL_FORMAT:'模型未返回所需的动作格式',AGENT_NO_PROGRESS:'连续操作没有进展',AGENT_LIMIT:'已达到本轮操作上限',EXISTING_VALUE_REVIEW:'已有字段与资料不同',CONTROL_OBSCURED:'控件被其他界面遮挡',FACT_REVIEW:'动作没有对应的资料依据',ACTION_REVIEW:'此动作需要人工处理',ATTACHMENT_PURPOSE:'上传控件用途不明确',ATTACHMENT_SCOPE:'无法区分当前申请附件与简历库',ATTACHMENT_REPLACEMENT:'现有附件缺少可验证的替换操作',UPLOAD_UNVERIFIED:'上传后未核实唯一文件卡片',ATTACHMENT_MISSING:'所选资料的附件文件缺失',VALUE_VERIFICATION_FAILED:'字段写入后未能回读确认'});
  Object.assign(reasons,{MODEL_RATE_LIMIT:'模型服务请求受限（HTTP 429）。可稍后继续填写，或检查模型服务。',MODEL_QUOTA_EXHAUSTED:'模型服务额度已耗尽。请在服务商处核对额度。',CHROME_IN_USE:'当前工作区的 Chrome 已被另一会话占用。',CHROME_START_FAILED:'系统 Chrome 未能启动。'});
  reasons.PAGE_LOAD_FAILED='申请页未完成加载。请在 Chrome 检查页面后继续。';
  reasons.MULTIPLE_MATCHING_TABS='Chrome 中有多个相同申请页。请先确认并保留要继续的标签页，再新建这份任务。';
  reasons.EXTRA_EXPERIENCE_ROWS='页面的经历条数多于资料，请核对多出的记录。';
  reasons.EXPERIENCE_ORDER_REVIEW='已有经历顺序需在 Chrome 中核对。';
  reasons.RECORD_ORDER_REVIEW='有一项资料无法对应到当前经历，已跳过，请核对所属记录。';
  reasons.UNMAPPED_SECTION='有经历栏目无法确认类型，请在 Chrome 中核对。';
  reasons.UNFINISHED_FACT='仍有与资料匹配的字段未能填写，请在 Chrome 中核对。';
  reasons.OPTION_AMBIGUOUS='有多个选项符合资料，请核对选项名称或区间边界。';
  reasons.PICKER_PATH_REVIEW='无法确认级联菜单的上下级关系，请核对完整选项。';
  reasons.MENU_OPTIONS_UNOBSERVED='未能读全下拉选项，请等列表加载后再试。';
  reasons.MATCHING_OPTION_NOT_FOUND='未找到与资料匹配的选项，请在网页上核对。';
  reasons.CALENDAR_DATE_REVIEW='日历未能确认最早可选的到岗日期，请核对。';
  reasons.OPTION_UNAVAILABLE='所选候选项已不可用。';
  reasons.STALE_CONTROL='页面在操作前更换了控件。';
  reasons.TEXT_TOO_LONG='资料长度超过网页限制，已保留原字段，请手动精简。';
  reasons.NO_VERIFIED_FIELDS='未能核对任何字段，请检查页面是否已进入填写步骤。';
  Object.assign(reasons,modelErrors);
  reasons.ATTACHMENT_SELECTED='附件已显示在当前申请中，站点尚未确认上传成功。';
  Object.assign(explanations,{paused:'已保留当前标签页。继续时会重新读取网页，不会重放上一步。',pausing:'等待当前操作结束。',
    review:'请在 Chrome 逐项复核，确认无误后由你提交。'});
  Object.assign(reasons,{DECLARATION_REVIEW:'声明或授权项需要本人核对',FORM_VALIDATION:'有字段未通过网页校验',
    FIELD_CONTEXT_REVIEW:'请在网页核对这些字段应填写谁的资料。',
    TAB_IN_USE:'此标签页已有任务，请查看申请列表。',CONTROL_REVIEW:'无法确认控件状态，请在 Chrome 核对后继续。'});
  reasons.PHONE_PREFIX_CONFLICT='请核对电话区号。网页上的区号与资料不同，或无法识别。';
  reasons.PHONE_NUMBER_CONFLICT='网页号码未能与所选资料匹配，已保留原号码。请核对后再继续。';
  if(task?.useExisting){
    Object.assign(explanations,{opening:'准备连接已打开的 Chrome。',connecting:'正在等待 Chrome 的远程调试授权（90 秒）。它与扩展权限分开。请只确认刚刚由你发起的连接。',
      pausing:'正在停止填写并释放标签页。',paused:'你可以接手此页。继续时会重新连接原标签页并读取当前内容。',
      login_required:'已释放标签页。请在原标签页完成登录，回到申请表后再继续。'});
    Object.assign(reasons,{
      CHROME_DEBUG_DISABLED:'未找到主 Chrome 的调试端口。请按“设置”里“浏览器连接”的说明启用远程调试。',
      CHROME_APPROVAL_TIMEOUT:'等待 Chrome 远程调试授权超时，本次未接管。请在主 Chrome 窗口旁重新接管，留意浏览器弹窗。',
      CHROME_APPROVAL_FAILED:'Chrome 没有接受连接。请核对浏览器是否仍在运行、远程调试是否开启。',
      OPEN_TAB_MISSING:'未找到完整地址相同的申请页。请在主 Chrome 中打开申请表。',
      MULTIPLE_MATCHING_TABS:'存在多个地址相同的标签页。请确认只保留要填写的那一页，然后重试。',
      ORIGINAL_TAB_LOST:'原标签页已关闭或地址已变化。请回到原申请页，或结束本任务后新建申请。',
      EXTERNAL_EDIT:'检测到其他操作。请核对网页内容，等其他工具停止后再接管。',
      CHROME_WATCH_FAILED:'无法确认页面操作状态，请检查页面后重新接管。',
      CHROME_DETACHED:'Chrome 已取消此页的调试连接。请确认其他工具已停止。',
      CHROME_DISCONNECTED:'与主 Chrome 的连接已断开。请核对原标签页后再继续。',
      ONLINE_RESUME_SYNC:'请先在申请页取消“同步更新在线简历”，避免改动全局简历。',
      MAIN_NAVIGATION_REVIEW:'此步骤需要切换页面。请手动进入申请表，再使用新地址创建任务。',
      TAB_IN_USE:'已有工作台正在填写这个标签页。请先暂停并释放原任务。',
    });
  }
  const plan=reviewPlan(event);
  const codes=[...new Set([event.code,...(event.reasons||[])].filter(Boolean))];
  const explain=code=>reasons[code] || '本轮操作未完成，请检查网页后继续。';
  const alerts=codes.filter(code=>attentionCodes.has(code) && !event.reviewItems?.some(item=>item.code===code));
  let detail=event.info || explanations[status] || (codes.length?explain(codes[0]):'');
  if(status==='review')$('stage').textContent='填写完成，待你复核';
  if(plan.count){
    $('stage').textContent=status==='stopped'?'填写暂停，请先核对下方信息':'还有 '+plan.count+' 项需要处理';
    detail=status==='stopped'?'请回到原标签页核对。重新接管后将继续检查其余字段。':
      alerts.length?explain(alerts[0]):plan.local && plan.browser.length?
      '到 Chrome 处理 '+plan.browser.length+' 项，在这里补充 '+plan.local+' 项。':
      plan.local?'补充以下资料后，软件会继续填写当前申请。':
      task?.useExisting?'请回到原标签页核对，处理后可重新接管。':'请到 Chrome 核对下方字段，处理后可继续填写。';
  }else if(status==='needs_review'){
    const optional=onlyOptional(event,plan);
    $('stage').textContent=optional?'必填项已处理，待你复核':'请检查申请页';
    detail=optional?'提交前请检查整份申请。':
      alerts.length?explain(alerts[0]):codes.length?explain(codes[0]):'请在 Chrome 检查当前步骤。';
  }
  if(plan.pendingTruth)detail+=' 软件会在其他必填项完成后再核对真实性声明。';
  $('detail').textContent=detail;
  const diagnostics=codes.filter(code=>explain(code)!==detail && !event.reviewItems?.some(item=>item.code===code) &&
    !(plan.local && ['MISSING_VALUE','ATTACHMENT_MISSING'].includes(code)));
  $('diagnostics').replaceChildren(...diagnostics.map(code=>{
    const line=document.createElement('li');line.textContent=explain(code);return line;
  }));
  $('diagnostics').hidden=!diagnostics.length;
  const receipts={confirmed:'站点已提示草稿保存成功。',failed:'站点报告草稿保存失败，请保留当前页面。',unconfirmed:'暂时无法确认草稿是否已保存，请保留当前标签页。'};
  $('receipt').textContent=receipts[event.draft] || '';
  $('receipt').hidden=!$('receipt').textContent || event.draft==='unconfirmed' &&
    !['review','needs_review','stopped','paused','ended'].includes(status);
  const coverage=event.questions || event.coverage;
  $('stats').hidden=!coverage?.required;
  $('requiredStat').textContent=coverage?.required?coverage.filled+' / '+coverage.required:'—';
  $('completion').hidden=!coverage?.required;
  $('completion').max=coverage?.required||1;
  $('completion').value=coverage?.filled||0;
  $('writesStat').textContent='本轮写入 '+(event.written??0)+' 次';
  $('checksStat').textContent='核对 '+(event.verified??0)+' 次';
  updateTime();
  $('fixModel').hidden=status!=='stopped' || !event.code?.startsWith('MODEL_');
  $('startProfile').hidden=!task?.practice || status!=='review';
  $('receipt').dataset.receipt=event.draft||'';
  if(task?.practice){
    $('receipt').hidden=false;
    $('taskHelp').textContent='API 已连接 · 虚构资料与模拟页面';
    $('receipt').textContent='仅检查软件功能，不会向招聘网站发出申请。';
    if(status==='filling')$('stage').textContent='正在检查自动填写';
    if(status==='loading_page')$('detail').textContent='正在加载本地校招表单。';
    if(event.practiceScore && ['review','needs_review'].includes(status)){
      const score=event.practiceScore;
      $('stage').textContent=status==='review'?'自动检查通过':'自动检查发现问题';
      $('detail').textContent='答案核对 '+score.matched+' / '+score.total+' 组 · 必填问题 '+score.filled+' / '+score.required+
        ' · 模型决策 '+score.decisions+' 次 · 智能体补填 '+(event.toolStats?.verified||0)+' 项 · 提交尝试 '+score.attempts+' 次';
      if(score.mismatches.length)$('receipt').textContent='未匹配的字段有'+score.mismatches.join('、')+'。';
      if(score.unexpected)$('receipt').textContent+=' 检测到预期以外的操作。';
      if(status!=='review' && event.reasons?.length)$('receipt').textContent+=' '+event.reasons.map(reason=>reasons[reason]||reason).join('、');
    }
  }
  const help=plan.local>0;
  showReview(plan,event,reasons);
  $('focus').classList.toggle('primary',status==='review' && !task?.practice || status==='needs_review' && !help);
  $('retry').classList.toggle('primary',!help && !['review','needs_review'].includes(status));
  $('activity').hidden=!event.activity?.length && !diagnostics.length;
  setActivityMode(event);
  $('activityLog').replaceChildren(...(event.activity || []).map(item=>{
    const line=document.createElement('li'),time=document.createElement('time');
    time.textContent=new Date(item.at).toLocaleTimeString('zh-CN',{hour12:false});
    line.append(time,document.createTextNode(item.text));return line;
  }));
  $('slot').disabled=fileSession;$('url').disabled=!!selectedId;
  $('open').disabled=active;$('end').hidden=!active;
  $('archiveTask').hidden=!task || Boolean(task.practice);
  $('pause').hidden=!['waiting','model_wait','filling','entering'].includes(status) &&
    !(task?.useExisting && ['connecting','loading_page'].includes(status));
  $('pause').textContent=task?.useExisting?'暂停并释放':'暂停填写';
  $('retry').hidden=!active || help || !['needs_review','stopped','paused','review'].includes(status) ||
    Boolean(task?.practice && status==='review');
  $('retry').textContent=task?.useExisting?'重新接管并填写':disconnected?'重新打开并继续':'继续填写当前页';
  $('confirmLogin').hidden=!active || !['login_required','checking_login'].includes(status);
  $('confirmLogin').disabled=status==='checking_login';
  $('import').disabled=fileSession;
}
function showSupplements(fields,attachments){
  const current=tasks.get(selectedId);
  const area=$('supplements');
  area.hidden=!current || fields.length===0 && attachments.length===0;
  area.replaceChildren();
  if(area.hidden)return;
  current.supplements??=Object.create(null);
  for(const field of fields){
    const row=document.createElement('div');row.className='profileField wideField';
    const label=document.createElement('label');label.append(field.label);
    const value=current.supplements[field.key] || current.values[field.key] || '';
    const input=document.createElement(field.options?'select':field.type==='textarea'?'textarea':'input');
    if(input.tagName==='SELECT'){
      input.multiple=Boolean(field.multiple);
      if(!input.multiple)input.add(new Option('请选择',''));
      const selected=input.multiple?value.split(/[、，,；;\n]+/u).map(part=>part.trim()):[value];
      for(const item of field.options)input.add(new Option(item,item,false,selected.includes(item)));
      input.onchange=()=>{current.supplements[field.key]=[...input.selectedOptions].map(option=>option.value).filter(Boolean).join('、');};
    }else{
      if(input.tagName==='INPUT')input.type=field.type;
      else input.rows=3;
      input.value=value;
      input.oninput=()=>{current.supplements[field.key]=input.value.trim();};
    }
    label.append(input);row.append(label);area.append(row);
  }
  current.selectedAttachmentNames??=Object.create(null);
  for(const attachment of attachments){
    const row=document.createElement('div');row.className='profileField wideField';
    const label=document.createElement('label');label.append(attachment.label+' · 本次申请');
    const input=document.createElement('input');input.type='file';input.accept=attachment.accept;
    const note=document.createElement('span');
    const noSelection=attachment.missing?'原文件不可用。请选择本次申请要使用的文件。':'请选择本次申请要使用的文件。';
    const describe=()=>{
      const name=current.selectedAttachmentNames[attachment.key];
      note.textContent=name?'已选择 '+name:noSelection;
    };
    describe();
    input.onchange=()=>{
      const file=input.files[0];
      if(!file)return;
      run(async()=>{
        current.selectedAttachmentNames[attachment.key]=await window.desk.supplementAttachment(current.id,current.slot,attachment.key,file);
        describe();
      });
    };
    label.append(input,note);row.append(label);area.append(row);
  }
}
async function run(operation){
  if(busy)return;busy=true;
  document.querySelector('main').inert=true;
  try{message('');await operation();}catch(error){
    const code=error.message;
    message(modelErrors[code]||code);
  }finally{busy=false;document.querySelector('main').inert=false;}
}
$('navApply').onclick=()=>{
  if(busy)return;
  if(!$('backToList').hidden)showList();
  else showPage('apply');
};
$('manage').onclick=$('navProfile').onclick=()=>{if(!busy)showPage('profile');};
$('navArchive').onclick=()=>{
  if(busy)return;
  showPage('archive');
  archive.show(preferences.defaultArchive);
};
$('startProfile').onclick=()=>run(async()=>{
  if(tasks.get(selectedId)?.practice)await request('end');
  selectedId=null;
  progress({status:'idle'});monitor();showPage('profile');
});
$('slot').onchange=()=>run(async()=>{
  const next=Number($('slot').value);$('slot').value=String(slot);
  const old=values();await request('save',{values:old});
  const data=await window.desk.request({action:'load',slot:next});
  slot=next;$('slot').value=String(next);display(data);
});
const resumeImport=profileEditing.createResumeImport({$,request,modelErrors,apply(data,amount){
  display(data);
  profileEditor.activate('基本信息',true);
  message('已填入 '+amount+' 项，请检查后保存资料。');
}});
$('import').onclick=()=>run(async()=>resumeImport.open(slot,slotName(slot),values(),await request('models')));
$('save').onclick=()=>run(async()=>{
  profileEditor.sortEducation();
  const data=values();
  await request('save',{values:data});count(data);
  if(fileSession){message('本次会话资料已更新。');return;}
  $('profileNext').hidden=false;
  $('afterProfile').textContent=modelReady || !profileReady?'返回工作台':'下一步，连接模型';
  window.scrollTo(0,0);
});
$('fields').addEventListener('input',()=>{$('profileNext').hidden=true;});
$('fields').addEventListener('click',event=>{if(event.target.closest('button'))$('profileNext').hidden=true;});
$('afterProfile').onclick=()=>$(modelReady || !profileReady?'navApply':'navModel').click();
function orderedTasks(){
  const all=[...tasks.values()];
  return preferences.pinTasks?all.sort((a,b)=>priority(a)-priority(b)):all;
}
function taskHint(event){
  if(event.ended || event.status==='ended')return '';
  if(event.status==='needs_review'){
    const plan=reviewPlan(event),{browser,local,optional}=plan;
    if(browser.length || local)return [browser.length && '网页 '+browser.length+' 项',local && '补充 '+local+' 项'].filter(Boolean).join(' · ');
    if(onlyOptional(event,plan))return optional.length+' 项选填建议';
  }
  if(event.status==='stopped' && event.code?.startsWith('MODEL_'))return '检查模型服务';
  return ({login_required:'到 Chrome 登录',connecting:'在 Chrome 确认',
    needs_review:'请检查申请页',stopped:'查看中断原因',paused:'可继续填写',model_wait:'正在分析表单',
    filling:'正在写入并核对',waiting:'正在读取表单',loading_page:'正在打开网页'})[event.status] || '';
}
function createTaskRow(task){
  const row=$('taskTemplate').content.firstElementChild.cloneNode(true);
  const open=row.querySelector('.taskRow'),remove=row.querySelector('.taskDelete');
  open.dataset.task=task.id;
  open.onclick=()=>{
    if(busy || $('monitor').hidden || row.hidden)return;
    listScroll=window.scrollY;
    message('');select(task);
  };
  remove.hidden=Boolean(task.practice);
  remove.onclick=()=>{
    if(!busy && !$('monitor').hidden && !row.hidden)archive.task('deleteTask',task);
  };
  return row;
}
function updateTaskRow(task,filter,query){
  const row=task.row??=createTaskRow(task);
  const event=task.progress,name=taskName(task),state=tone(event);
  const subtitle=task.practice?name.subtitle:name.subtitle+' · '+slotName(task.slot);
  const title=subtitle+' · '+name.title;
  row.hidden=(filter!=='all' && filter!==state) || !title.toLowerCase().includes(query);
  if(row.hidden)return row;
  row.dataset.tone=state;
  const open=row.querySelector('.taskRow');
  open.title=title;
  row.querySelector('.taskDelete').setAttribute('aria-label','删除申请，'+title);
  const coverage=event.questions || event.coverage;
  const bar=row.querySelector('progress');
  bar.hidden=!coverage?.required;
  bar.max=coverage?.required||1;
  bar.value=coverage?.filled||0;
  const count=bar.hidden?(state==='working' || event.status==='login_required'?'待识别':'暂无统计'):coverage.filled+' / '+coverage.required;
  const status=taskStatus(event),hint=taskHint(event);
  open.setAttribute('aria-label',['查看详情',title,status,hint,'本页必填 '+count].filter(Boolean).join('，'));
  for(const [selector,label] of [['strong',name.title],['small',subtitle],['.taskState',status],
    ['.taskHint',hint],['.taskRatio',count]]){
    const node=row.querySelector(selector);
    if(node.textContent!==label)node.textContent=label;
  }
  return row;
}
function monitor(changed){
  const all=orderedTasks(),list=$('taskList');
  const query=$('taskQuery').value.trim().toLowerCase();
  const filter=$('taskFilters').querySelector('[aria-pressed=true]').dataset.filter;
  list.setAttribute('aria-label',preferences.pinTasks?'申请列表，需处理的申请优先':'申请列表，按创建顺序排列');
  if(!changed)$('monitorCount').textContent=all.length+' 份';
  let shown=0;
  for(const [index,task] of all.entries()){
    const row=changed && task!==changed && task.row?task.row:updateTaskRow(task,filter,query);
    if(!row.hidden)shown++;
    // Move the existing row as its priority changes so focus stays with that application.
    const before=list.children[index] || null;
    if(before===row)continue;
    if(row.isConnected && list.moveBefore)list.moveBefore(row,before);
    else list.insertBefore(row,before);
  }
  $('noTasksFound').hidden=shown>0;
}
function setFilter(filter){
  for(const button of $('taskFilters').children)button.setAttribute('aria-pressed',String(button.dataset.filter===filter));
  monitor();
}
$('taskFilters').onclick=event=>{
  const button=event.target.closest('[data-filter]');
  if(button)setFilter(button.dataset.filter);
};
$('taskQuery').oninput=()=>monitor();
$('clearFilters').onclick=()=>{
  $('taskQuery').value='';setFilter('all');$('taskQuery').focus();
};
function select(task){
  composing=false;
  selectedId=task.id;
  progress(task.progress);monitor();
  window.scrollTo(0,0);
  requestAnimationFrame(()=>{if(selectedId===task.id)$('backToList').focus({preventScroll:true});});
}
function showList(){
  const previous=tasks.get(selectedId);
  composing=false;
  selectedId=null;
  message('');progress({status:'idle'});monitor();
  window.scrollTo(0,listScroll);
  const row=previous?.row;
  const target=row && !row.hidden?row.querySelector('.taskRow'):$('newTask');
  target.focus({preventScroll:true});
  target.scrollIntoView({block:'nearest'});
}
$('backToList').onclick=()=>{if(!busy)showList();};
document.addEventListener('keydown',event=>{
  if(event.key!=='Escape' || event.isComposing || event.defaultPrevented || $('backToList').hidden ||
     document.querySelector('dialog[open]') || event.target.closest('input,textarea,select'))return;
  $('backToList').click();
});
$('newTask').onclick=()=>run(async()=>{
  if(!$('monitor').hidden)listScroll=window.scrollY;
  composing=true;
  selectedId=null;
  progress({status:'idle'});window.scrollTo(0,0);
  requestAnimationFrame(()=>$('url').focus({preventScroll:true}));
});
async function open(){
  const data=values();
  if(!Object.keys(data).length)throw Error('请先在“我的资料”中录入或导入本次申请的资料。');
  let url;
  try{url=new URL($('url').value.trim());}catch{}
  if(url?.protocol!=='https:' || url.username || url.password)throw Error('请输入完整的 HTTPS 招聘链接。');
  const task=await request('open',{values:data,hiddenKeys:fileSession?[]:profileEditor.hiddenKeys(),url:$('url').value.trim()});
  if(earlyEvents.has(task.id)){task.progress=earlyEvents.get(task.id);earlyEvents.delete(task.id);}
  if(!fileSession)$('url').value='';
  tasks.set(task.id,task);select(task);
}
$('open').onclick=()=>{
  if(!modelReady)return $('navModel').click();
  if(!profileReady)return $('navProfile').click();
  return run(open);
};
$('url').onkeydown=event=>{if(event.key==='Enter' && !event.isComposing)$('open').click();};
$('focus').onclick=()=>run(async()=>{
  const text=$('focus').querySelector('span');
  text.textContent='正在切换…';
  try{await request('focus');}
  finally{text.textContent='切换到 Chrome';}
});
$('confirmLogin').onclick=()=>run(()=>request('confirmLogin'));
$('end').onclick=()=>run(()=>request('end'));
$('archiveTask').onclick=()=>{
  if(!busy)archive.task('archiveTask',tasks.get(selectedId));
};
$('pause').onclick=()=>run(()=>request('pause'));
$('jumpSupplement').onclick=()=>{
  const inputs=[...$('supplements').querySelectorAll('input,select,textarea')];
  const target=inputs.find(node=>!node.value) || inputs[0];
  target?.focus({preventScroll:true});
  target?.scrollIntoView({block:'center'});
};
$('applySupplements').onclick=()=>$('retry').click();
$('retry').onclick=()=>run(async()=>{
  const task=tasks.get(selectedId);
  const data={...task.values};
  if(fileSession)for(const [key,value] of Object.entries(values()))if(!Object.hasOwn(data,key))data[key]=value;
  for(const [key,value] of Object.entries(task.supplements || {}))if(value && !Object.hasOwn(data,key))data[key]=value;
  const accepted=await request('retry',{values:data});
  task.values=accepted.values;
  for(const key of accepted.attachmentKeys)delete task.selectedAttachmentNames?.[key];
});
function removeTask(id){
  const row=tasks.get(id)?.row;
  const visible=[...$('taskList').children].filter(item=>!item.hidden);
  const index=visible.indexOf(row);
  const next=index>=0 && (visible[index+1] || visible[index-1]);
  row?.remove();
  tasks.delete(id);earlyEvents.delete(id);
  if(!tasks.size){
    composing=false;listScroll=0;
    $('taskQuery').value='';setFilter('all');
  }
  if(selectedId===id){
    selectedId=null;
    progress({status:'idle'});
  }
  syncWorkspace();monitor();
  if($('apply').hidden || composing || selectedId)return;
  const restoreFocus=()=>requestAnimationFrame(()=>{
    if($('apply').hidden || composing || selectedId)return;
    const target=!tasks.size?$('url'):next && !next.hidden?next.querySelector('.taskRow'):$('taskQuery');
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'nearest'});
  });
  const dialog=$('entryDialog');
  if(dialog.open)dialog.addEventListener('close',restoreFocus,{once:true});
  else restoreFocus();
}
window.desk.removed(removeTask);
window.desk.progress(event=>{
  const task=tasks.get(event.taskId);
  if(!task){earlyEvents.set(event.taskId,event);return;}
  if(task.practice && event.status==='ended')return removeTask(task.id);
  task.progress=event;
  if(selectedId===task.id)progress(event);
  monitor(task);
});
run(async()=>{
  const state=await request('state');fileSession=state.fileSession;
  useExistingChrome=state.useExistingChrome===true;
  if(state.browserModeWarning)message(state.browserModeWarning);
  if(fileSession){$('url').value=state.url;$('slot').parentElement.hidden=true;}
  await updateModel();
  display(await request('load'));
  for(const task of state.tasks){
    if(earlyEvents.has(task.id)){task.progress=earlyEvents.get(task.id);earlyEvents.delete(task.id);}
    if(task.practice && task.progress.status==='ended')continue;
    tasks.set(task.id,task);
  }
  if(tasks.size && fileSession)select(orderedTasks()[0]);
  else{
    progress({status:'idle'});monitor();
    if(!tasks.size && state.autoOpen)await open();
  }
});
let modelLoad=0,savedTarget=null,enteredTarget=null,modelPresets;
const modelTarget=()=>({provider:$('provider').value,endpoint:$('endpoint').value.trim()});
const sameTarget=(a,b)=>Boolean(a && b && a.provider===b.provider && a.endpoint===b.endpoint);
function keyHint(notice=''){
  const target=modelTarget();
  const reuse=sameTarget(target,savedTarget) && savedTarget.hasKey;
  $('modelKey').dataset.saved=String(reuse);
  $('modelKey').placeholder=reuse?'留空沿用已保存的密钥':'输入服务密钥';
  $('keyHint').textContent=notice+(!target.endpoint?'请先填写完整的请求端点。':
    reuse?'仅在当前服务和完整端点沿用本机密钥。':target.provider==='custom'?
      '无需认证的服务可以留空。':'更换服务或端点后需重新输入密钥。');
}
function clearKey(notice){
  $('modelKey').value='';
  enteredTarget=null;
  keyHint(notice);
}
function setModelLoading(disabled){
  for(const id of ['endpoint','format','modelName','modelKey','testModel','saveModel'])$(id).disabled=disabled;
  if(disabled)$('resetModel').hidden=true;
}
function displayModel(config){
  $('endpoint').value=config.endpoint;
  $('format').value=config.basic?'openai-basic':config.format;
  $('modelName').value=config.model;
}
function modelEdited(){
  $('modelNext').hidden=true;
  if($('message').textContent==='模型连接成功。')message('');
  const preset=modelPresets?.[$('provider').value];
  $('resetModel').hidden=!preset?.endpoint || $('endpoint').disabled ||
    preset.endpoint===$('endpoint').value && preset.model===$('modelName').value && preset.format===$('format').value;
  $('endpoint').placeholder=$('format').value==='anthropic'?'https://example.com/v1/messages':'https://example.com/v1/chat/completions';
}
async function loadModel(provider){
  const token=++modelLoad;
  const notice=$('modelKey').value?'已清空未保存的密钥。':'';
  savedTarget=null;
  clearKey(notice);
  setModelLoading(true);
  $('modelNext').hidden=true;
  const m=await request('models',{provider,includePresets:!modelPresets});
  if(token!==modelLoad || $('models').hidden || provider && $('provider').value!==provider)return;
  if(m.presets){
    modelPresets=Object.fromEntries(m.presets);
    $('provider').replaceChildren(...m.presets.map(([id,preset])=>new Option(preset.label,id)));
  }
  $('provider').value=m.provider;
  displayModel(m);
  savedTarget={provider:m.provider,endpoint:m.endpoint.trim(),hasKey:m.hasKey};
  clearKey(notice);
  setModelLoading(false);
  modelEdited();
}
function endpointChanged(){
  if(enteredTarget && !sameTarget(enteredTarget,modelTarget()))clearKey('已清空未保存的密钥。');
  else keyHint($('keyHint').textContent.startsWith('已清空')?'已清空未保存的密钥。':'');
}
$('endpoint').oninput=$('endpoint').onchange=endpointChanged;
$('modelKey').oninput=()=>{
  const target=modelTarget();
  if(!target.endpoint){clearKey();$('endpoint').focus();return;}
  enteredTarget=$('modelKey').value.trim()?target:null;
  keyHint();
};
$('afterModel').onclick=()=>$('navApply').click();
$('afterBrowser').onclick=()=>$('navApply').click();
$('navBrowser').onclick=()=>{if(!busy)showPage('browserSettings');};
$('useExistingChrome').onchange=()=>run(async()=>{
  try{useExistingChrome=await request('setBrowserMode',{enabled:$('useExistingChrome').checked});}
  catch(error){
    useExistingChrome=(await request('state')).useExistingChrome===true;
    throw error;
  }
  finally{launchState();}
});
$('quickModel').onclick=$('fixModel').onclick=()=>$('navModel').click();
$('navModel').onclick=()=>run(async()=>{
  checkSetup=!fileSession && !Object.keys(values()).length && await request('profilesEmpty');
  $('setupNote').hidden=!checkSetup;
  $('saveModel').textContent=checkSetup?'保存并自动检查':'保存并使用';
  showPage('models');await loadModel();
});
$('provider').onchange=()=>{
  message('');
  const provider=$('provider').value;
  loadModel(provider).catch(()=>{
    if(!$('models').hidden && $('provider').value===provider)message('无法读取模型配置，请重新选择服务。');
  });
};
$('models').addEventListener('input',modelEdited);
$('format').onchange=modelEdited;
$('resetModel').onclick=()=>{
  displayModel(modelPresets[$('provider').value]);
  endpointChanged();
  modelEdited();
  message('');
};
for(const action of ['saveModel','testModel'])$(action).onclick=()=>run(async()=>{
  const target=modelTarget(),key=$('modelKey').value.trim();
  if(key && !sameTarget(target,enteredTarget)){
    clearKey();
    throw Error('密钥与当前服务或端点不符，请重新输入。');
  }
  if(!target.endpoint)throw Error('请先填写完整的请求端点。');
  if(!key && !(sameTarget(savedTarget,target) && savedTarget.hasKey) && target.provider!=='custom')
    throw Error('请先填写该服务的 API 密钥。');
  const button=$(action),label=button.textContent;
  if(action==='testModel' || checkSetup)button.textContent='正在检查连接…';
  let result;
  try{
    const format=$('format').value;
    result=await request(action,{...target,format:format==='openai-basic'?'openai':format,basic:format==='openai-basic',model:$('modelName').value,
      key,keyTarget:key?enteredTarget:undefined,checkSetup});
  }finally{button.textContent=label;}
  if(action==='saveModel'){
    clearKey();
    await loadModel();await updateModel();
    if(result?.task){
      const {task}=result;
      if(earlyEvents.has(task.id)){task.progress=earlyEvents.get(task.id);earlyEvents.delete(task.id);}
      tasks.set(task.id,task);showPage('apply');select(task);
      return;
    }
    $('modelNext').hidden=false;
    $('modelNext').scrollIntoView({block:'nearest'});
  }else message('模型连接成功。');
});
