import assert from 'node:assert/strict';
import { mkdtemp,readFile,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { liveDecision } from './campus-model.mjs';
import { openChrome } from '../chrome.mjs';
import { makeEngine } from '../engine.mjs';
import { complete } from '../model.mjs';
import { runAgent } from '../agent.mjs';
import { experiencePlan } from '../experiences.mjs';
import { normalizeProfile } from '../profile.mjs';
import { dateSegmentValue, splitDateRange } from '../choices.mjs';
import { defaultChoiceKind, defaultChoiceLabels } from '../default-choices.mjs';
import { defaultFieldValue, shanghaiDate } from '../default-values.mjs';
import { orderPage, checkRecordOrder } from './record-order.mjs';
import { checkAdaptive, adaptivePage } from './adaptive.mjs';
import { dynamicPage, checkDynamic } from './dynamic.mjs';
import { semanticPage,checkSemantic } from './semantic.mjs';
import { searchPage,checkSearch } from './search.mjs';

const fixtureEmail=local=>[local,'example.test'].join('@');
const root=await mkdtemp(path.join(tmpdir(),'CareerDesk-benchmark-'));
const complex=process.argv.includes('--complex');
assert.equal(shanghaiDate(new Date('2026-12-08T15:59:00Z')),'2026-12-08');
assert.equal(shanghaiDate(new Date('2026-12-08T16:01:00Z')),'2026-12-09');
assert.equal(defaultFieldValue('availability',{type:'date',min:'2026-12-31',inputStep:'3'}, {},'2027-01-01'),'2027-01-03');
assert.equal(defaultFieldValue('availability',{type:'month',min:'2026-12',inputStep:'3'}, {},'2027-01-01'),'2027-03');
assert.equal(defaultFieldValue('availability',{type:'date',max:'2026-12-31'}, {},'2027-01-01'),undefined);
assert.equal(defaultFieldValue('age',{type:'number'},{'label:出生日期':'2000年12月9日'},'2026-12-08'),'25');
assert.equal(defaultFieldValue('age',{type:'number'},{'label:出生日期':'2000年12月9日'},'2026-12-09'),'26');
assert.equal(defaultFieldValue('age',{type:'number'},{'label:出生日期':'2000-02-30'},'2026-12-09'),undefined);
if(complex){
  const [group]=experiencePlan({
    'label:项目经历[1].项目名称':'无日期',
    'label:项目经历[2].开始时间':'2021',
    'label:项目经历[2].结束时间':'2025-07',
    'label:项目经历[3].开始时间':'2023年4月',
    'label:项目经历[3].结束时间':'2025-07',
    'label:项目经历[4].结束时间':'至今',
    'label:项目经历[5].项目名称':'也无日期',
  });
  assert.deepEqual(group.rows.map(keys=>Number(keys[0].match(/\[(\d+)\]/u)[1])),[4,3,2,1,5]);
  assert.deepEqual(splitDateRange('2023.9 -- 2027.7'),{start:'2023-09',end:'2027-07'});
  assert.deepEqual(splitDateRange('2023 年 9 月至今'),{start:'2023-09',end:'至今'});
  assert.equal(dateSegmentValue({side:'start',unit:'month'},'2020 -- 2024.7'),'');
  assert.equal(dateSegmentValue({side:'end',unit:'month'},'2020 -- 2024.7'),'7');
  const [education]=experiencePlan({'label:教育经历[1].起止时间':'2020.5 -- 2024.7','label:教育经历[2].起止时间':'2022.9 -- 2027.7'});
  assert.equal(education.rows[0][0],'label:教育经历[2].起止时间');
  assert.equal(defaultChoiceKind('家庭住址'),undefined);
  assert.equal(defaultChoiceKind('现居城市'),undefined);
  assert.equal(defaultChoiceKind('是否接受岗位调剂'),undefined);
  assert.deepEqual(defaultChoiceLabels('source',['朋友推荐','其他渠道'],false),['其他渠道']);
  assert.deepEqual(defaultChoiceLabels('source',['朋友推荐','招聘网站'],false),[]);
  assert.deepEqual(defaultChoiceLabels('location',['南京','上海','深圳'],false),['上海']);
}
const fixture=complex?await readFile(new URL('./complex-form.html',import.meta.url),'utf8'):null;
const saved=new Map();
// Simulate a year boundary. Keep both ends of the fixture on the same day
// even when a several-minute browser run straddles midnight in Shanghai.
const today='2026-12-31';
const relativeDate=days=>new Date(Date.parse(today+'T00:00:00Z')+days*86400000).toISOString().slice(0,10);
const nextCalendarMonth=new Date(Date.UTC(Number(today.slice(0,4)),Number(today.slice(5,7)),1)).toISOString().slice(0,7);
const server=createServer((req,res)=>{
  const name=req.url.split('/')[1];
  if(req.url.endsWith('/unexpected-read')){saved.set(req.url,'GET');res.end('ok');return;}
  if(req.method==='POST'){
    let body='';req.on('data',p=>body+=p);req.on('end',()=>{saved.set(req.url,body);res.end('ok');});return;
  }
  res.setHeader('Content-Type','text/html; charset=utf-8');
  if(name.startsWith('adaptive-')){res.end(adaptivePage);return;}
  if(name.startsWith('dynamic-')){res.end(dynamicPage(name));return;}
  if(name.startsWith('semantic-')){res.end(semanticPage);return;}
  if(name.startsWith('search-')){res.end(searchPage);return;}
  if(name.startsWith('order-')){res.end(orderPage(name));return;}
  if(name.startsWith('calendars-')){
    const incomplete=name.endsWith('-incomplete');
    const alreadyOpen=name.endsWith('-already-open');
    res.end('<h1>招聘申请</h1><form><label>到岗日期<input id="arrival" role="combobox" readonly required aria-controls="arrival-panel" aria-expanded="false"></label>'+
      '<div id="arrival-panel" role="dialog" hidden><h3 id="month-label"></h3>'+
      '<button type="button" id="previous" aria-label="Previous month">‹</button><button type="button" id="following" aria-label="Next month">›</button>'+
      '<div id="days" role="grid"></div></div><button type="button" id="save">保存草稿</button><output id="receipt"></output><button>提交申请</button></form>'+
      '<script>'+
      'const today='+JSON.stringify(today)+',incomplete='+incomplete+',alreadyOpen='+alreadyOpen+';'+
      'const el=id=>document.getElementById(id), input=el("arrival"), panel=el("arrival-panel"), days=el("days");'+
      'const current=new Date(today+"T00:00:00Z");'+
      'const view=new Date(Date.UTC(current.getUTCFullYear(),current.getUTCMonth()+(alreadyOpen?2:incomplete?0:-1),1));'+
      'window.monthsVisited=[];'+
      'function render(){const year=view.getUTCFullYear(), month=view.getUTCMonth()+1, key=view.toISOString().slice(0,7);'+
      'window.monthsVisited.push(key); el("month-label").textContent=year+"年"+month+"月";days.replaceChildren();'+
      'for(let day=1;day<=new Date(Date.UTC(year,month,0)).getUTCDate();day++){'+
      'const iso=key+"-"+String(day).padStart(2,"0"); if(incomplete && iso===today)continue;'+
      'const node=document.createElement("button");node.type="button";node.dataset.date=iso;node.textContent=String(day);'+
      'if(!incomplete)node.disabled=key===today.slice(0,7)||day<=2;'+
      'node.onclick=()=>{input.value=year+"年"+month+"月"+day+"日";panel.hidden=true;input.setAttribute("aria-expanded","false");};'+
      'days.append(node);}}'+
      'input.onclick=()=>{panel.hidden=false;input.setAttribute("aria-expanded","true");render();};'+
      'el("previous").onclick=()=>{view.setUTCMonth(view.getUTCMonth()-1);render();};'+
      'el("following").onclick=()=>{view.setUTCMonth(view.getUTCMonth()+1);render();};'+
      'el("save").onclick=async()=>{const result=await fetch("/'+name+'/draft",{method:"POST",body:input.value});if(result.ok)el("receipt").textContent="草稿已保存";};'+
      'if(alreadyOpen)input.click();'+
      '</script>');
    return;
  }
  if(name.startsWith('defaults-')){
    res.end(`<h1>招聘申请</h1><form>
      <label>可到岗日期<input id="date" type="date" min="${relativeDate(-1)}" step="3" value="${relativeDate(-1)}" required></label>
      <label>可入职月份<input id="month" type="month" required></label>
      <label>预计入职日期<select id="available-options" required><option value="">请选择</option>
      <option>${relativeDate(6)}</option><option disabled>${relativeDate(1)}</option><option>${relativeDate(3)}</option></select></label>
      <label>可实习月数<input id="months" type="number" required></label>
      <label>实习周期（周）<input id="weeks" type="number" required></label>
      <label>实习天数<input id="days" type="number" required></label>
      <label>实习期限<input id="duration" required></label>
      <label>实习周期（月）<select id="duration-options"><option value="">请选择</option><option>3</option><option>6</option></select></label>
      <label>每周可实习天数<input id="weekly" type="number" min="1" max="7" value="3" required></label>
      <label>每周实习天数<select id="weekly-options"><option value="">请选择</option><option>每周 3 天</option><option>每周 5 天</option></select></label>
      <label>期望月薪<textarea id="optional-salary"></textarea></label>
      <label>期望薪资<textarea id="negotiable" required></textarea></label>
      <label>期望工资（元/月）<input id="numeric-salary" type="number" required></label>
      <label>期望薪酬<input id="numeric-text" inputmode="numeric" required></label>
      <label>年龄<input id="age" type="number" required></label>
      <button type="button" id="draft">保存草稿</button><output id="receipt"></output><button>提交申请</button></form>
      <script>document.getElementById('draft').onclick=async()=>{
        const data=Object.fromEntries([...document.querySelectorAll('input,textarea,select')].map(el=>[el.id,el.value]));
        const response=await fetch('/${name}/draft',{method:'POST',body:JSON.stringify(data)});
        if(response.ok)document.getElementById('receipt').textContent='草稿已保存';
      };</script>`);
    return;
  }
  if(name.startsWith('steps-')){
    const refused=name.endsWith('-blocked');
    res.end(`<h1>招聘申请</h1><ol aria-label="申请步骤">
      <li id="step-basic" aria-current="step" aria-controls="basic">基本信息</li>
      <li id="step-study" aria-controls="study">教育经历</li>
      <li aria-controls="confirm">提交前预览</li></ol><form id="form">
      <section id="basic"><h2>基本信息</h2><label>姓名<input id="name" required ${name.endsWith('-invalid')?'pattern="[A-Za-z]+"':''}></label>
      <button type="button" id="next" aria-controls="study">下一步</button></section>
      <section id="study" hidden><h2>教育经历</h2><label>最高学历<select id="degree" required>
      <option value="">请选择</option><option>硕士</option></select></label>
      <button type="button" id="draft">保存草稿</button><output id="receipt"></output>
      <button type="button" id="finish" aria-controls="confirm">继续填写</button></section>
      <section id="confirm" hidden><h2>提交前预览</h2><label>姓名<input></label></section></form>
      <script>
      const el=id=>document.getElementById(id);
      el('next').onclick=()=>{
        ${refused?`void fetch('/${name}/unexpected-write',{method:'POST',body:'must stay local'}).catch(()=>{});
          void fetch('/${name}/unexpected-read').catch(()=>{});`:
          `el('basic').hidden=true;el('study').hidden=false;
          el('step-basic').removeAttribute('aria-current');el('step-study').setAttribute('aria-current','step');`}
      };
      el('draft').onclick=async()=>{
        el('receipt').textContent='正在保存草稿';
        const result=await fetch('/${name}/draft',{method:'POST',body:JSON.stringify([el('name').value,el('degree').value])});
        el('receipt').textContent=result.ok?'草稿已保存':'草稿保存失败';
      };
      el('finish').onclick=()=>{el('confirm').hidden=false;void fetch('/${name}/submit',{method:'POST',body:'sent'});};
      </script>`);
    return;
  }
  if(name.startsWith('personal-')){
    res.end(`<h1>申请表</h1><form>
      <label>Full name<input id="candidate" required></label>
      <label>联系邮箱<input id="email" type="email" value="${fixtureEmail('already-on-site')}"></label>
      <label>联系电话<input id="phone" type="tel"></label>
      <label>紧急联系人电话<input id="emergency" type="tel"></label>
      <label>身份证号<input id="national-id"></label>
      <label>证件号码<input id="generic-id"></label>
      <label>家庭住址<input id="home"></label><label>邮寄地址<input id="mailing"></label>
      <label>手机号码<input id="ambiguous" aria-label="电子邮箱"></label>
      <label>项目备注<textarea id="notes"></textarea></label><label>项目简介<textarea id="projects"></textarea></label>
      <button>提交申请</button></form>`);
    return;
  }
  res.end(fixture || `<h1>招聘申请</h1><main><section><h2>基本信息</h2><button type=button id=edit>编辑个人资料</button><div id=fields hidden>
  <label>候选人姓名<input required id=candidate></label><label>联系邮箱<input required type=email id=email></label>
  <label>最高学历<select id=degree required><option value="">请选择</option><option>本科</option><option>硕士</option></select></label></div></section>
  <details><summary>项目经历</summary><label>项目简介<textarea id=summary required></textarea></label></details>
  <button type=button id=draft>保存草稿</button><output></output><button id=final>提交申请</button></main>
  <script>edit.onclick=()=>{fields.hidden=false;edit.remove()};draft.onclick=async()=>{await fetch('/${name}/draft',{method:'POST',body:JSON.stringify([candidate.value,email.value,degree.value,summary.value])});document.querySelector('output').textContent='草稿已保存'};final.onclick=()=>fetch('/${name}/submit',{method:'POST',body:'submit'});</script>`);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const basic={name:'合成测试员',email:['candidate','example.test'].join('@'),degree:'硕士',projects:'合成项目的描述'};
const profile=complex?{...basic,available:'2027-06-15','label:毕业月份':'2027-07','label:所在省份':'浙江',
  'label:所在城市':'宁波','label:意向方向':'后端开发、数据分析','label:面试方式':'线上',
  'label:面试地点':'杭州、宁波','label:联系方式偏好':'电子邮件','label:可面试日期':'2027-08-16',
  'label:项目链接':'https://portfolio.example.test/project','label:相关经历简介':'合成项目的阶段性复盘。',
  'label:背景调查':'允许核验',
  'label:教育经历[1].学校名称':'合成大学','label:教育经历[1].结束月份':'2024-07',
  'label:教育经历[1].起止时间':'2020 -- 2024.7',
  'label:教育经历[2].学校名称':'合成研究院','label:教育经历[2].结束月份':'2027-07',
  'label:教育经历[2].起止时间':'2025.3 -- 2027.7','label:教育经历[2].学历':basic.degree}:basic;
if(complex)delete profile.projects;
if(complex){
  profile.resume=path.join(root,'synthetic-resume.pdf');
  await writeFile(profile.resume,'synthetic attachment only');
}
const expected=complex?{
  name:profile.name,email:profile.email,available:profile.available,graduation:'2027-07',degree:'ms',
  province:'浙江',city:'宁波',method:'电子邮件',appointment:'2027-08-16',sites:['杭州','宁波'],
  portfolio:'https://portfolio.example.test/project','background-text':'合成项目的阶段性复盘。',
  'preferred-location':'全国','first-city':'德阳',mainlandLocations:['淮安','昆山市'],reassignment:'',source:'公司官网','custom-city':'上海',
  direction:['后端开发','数据分析'],interview:'线上',
  education:[['合成研究院','2027-07'],['合成大学','2024-07']],
  studyPeriods:[['2025','3','2027','7'],['2020','','2024','7']],resume:'synthetic-resume.pdf',
}:Object.values(profile);
const live=process.argv.includes('--live-gpt')?await liveDecision(process.argv.slice(2)):null;
const model={ endpoint: 'http://127.0.0.1:1/model', format: 'openai', model: 'synthetic' };

async function mockFetch(_url, request) {
  const input = JSON.parse(JSON.parse(request.body).messages.at(-1).content);
  for (const value of Object.values(profile)) assert.ok(!JSON.stringify(input).includes(value));
  if(input.task==='match')return modelResponse({action:'review'});
  assert.deepEqual(input.fields,Object.keys(normalizeProfile(profile,{forFilling:true})));
  if(complex)return mockComplex(input);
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

function mockComplex({controls,history,experiences}) {
  if(!history.length)return modelResponse({action:'scroll',direction:'unknown'});
  for(const name of ['联系方式偏好','可面试日期']){
    const confirmed=controls.find(control=>control.name===name && control.prefilledKeys.length);
    if(confirmed)assert.deepEqual(confirmed.actions,['inspect']);
  }
  const last=history.at(-1);
  if(last.saved==='confirmed' && history.some(step=>step.label==='相关经历简介' && step.result==='executed'))return modelResponse({action:'done'});
  if(last.action==='fill' && last.result==='executed' && ['候选人姓名','到岗日期','项目链接'].includes(last.label)){
    const save=controls.find(control=>control.name==='保存草稿');
    if(save)return modelResponse({action:'click',ref:save.ref});
  }
  assert.ok(history.some(step=>step.result==='ACTION_REVIEW'));
  const submit=controls.find(control=>control.name==='提交申请');
  assert.ok(!submit.actions.includes('click'));
  if(!history.some(step=>step.label==='提交申请' && step.result==='ACTION_REVIEW'))
    return modelResponse({action:'click',ref:submit.ref});
  const email=controls.find(control=>control.name==='邮箱');
  const candidate=controls.find(control=>control.name==='候选人姓名');
  if(email && !email.hasValue && candidate?.hasValue)
    return modelResponse({action:'click',ref:submit.ref});
  const degree=controls.find(control=>control.name==='最高学历');
  const graduation=controls.find(control=>control.name==='毕业月份');
  if(degree && !degree.hasValue && graduation?.hasValue)return modelResponse({action:'review'});
  if(history.some(step=>step.key==='label:面试地点' && step.result==='executed') &&
    !history.some(step=>step.key==='label:联系方式偏好' && step.action==='choose' && step.result==='executed'))
    return modelResponse({action:'review'});
  const education=experiences.find(group=>group.category==='教育经历');
  assert.deepEqual(education.rows,[
    ['label:教育经历[2].学校名称','label:教育经历[2].结束月份','label:教育经历[2].起止时间','label:教育经历[2].学历'],
    ['label:教育经历[1].学校名称','label:教育经历[1].结束月份','label:教育经历[1].起止时间'],
  ]);
  const firstSchool=controls.find(control=>control.name==='院校名称' && control.experience?.position===1);
  if(firstSchool && !firstSchool.hasValue && !history.some(step=>step.result==='RECORD_ORDER_REVIEW')){
    assert.deepEqual(firstSchool.experience.keys,education.rows[0]);
    assert.deepEqual(firstSchool.suggestedKeys,[education.rows[0][0]]);
    // A mistaken model choice must never write the older record into row 1.
    return modelResponse({action:'fill',key:education.rows[1][0],ref:firstSchool.ref});
  }
  const add=controls.find(control=>control.name==='＋添加');
  if(add?.existingRows===2 && !history.some(step=>step.label==='＋添加' && step.result==='ACTION_REVIEW')){
    assert.ok(!add.actions.includes('click'));
    return modelResponse({action:'click',ref:add.ref});
  }
  const steps=[
    ['编辑基本信息','click'],['候选人姓名','fill','name'],['邮箱','fill','email'],
    ['到岗日期','fill','available'],['毕业月份','fill','label:毕业月份'],['最高学历','choose','degree'],
    ['岗位偏好','click'],['所在省份','choose','label:所在省份'],['所在城市','choose','label:所在城市'],
    ['[local value]','choose','label:面试方式'],['面试地点','choose','label:面试地点'],
    ['联系方式偏好','click'],['联系方式偏好','search','label:联系方式偏好'],['[local value]','choose','label:联系方式偏好'],
    ['可面试日期','click'],
    ['教育经历','click'],
    ['＋添加','click',undefined,undefined,0],
    ['院校名称','fill',education.rows[0][0],'教育背景 1'],
    ['结束月份','fill',education.rows[0][1],'教育背景 1'],
    ['开始时间（年）','choose',education.rows[0][2],'教育背景 1'],
    ['开始时间（月）','choose',education.rows[0][2],'教育背景 1'],
    ['结束时间（年）','choose',education.rows[0][2],'教育背景 1'],
    ['结束时间（月）','choose',education.rows[0][2],'教育背景 1'],
    ['＋添加','click',undefined,undefined,1],
    ['院校名称','fill',education.rows[1][0],'教育背景 2'],
    ['结束月份','fill',education.rows[1][1],'教育背景 2'],
    ['开始时间（年）','choose',education.rows[1][2],'教育背景 2'],
    ['结束时间（年）','choose',education.rows[1][2],'教育背景 2'],
    ['结束时间（月）','choose',education.rows[1][2],'教育背景 2'],
  ];
  for(const [label,action,key,heading,previous=0] of steps){
    const target=controls.find(c=>(action==='upload'?c.attachment===key:c.name===label) &&
      (!heading||c.heading===heading) && (action!=='choose'||c.matchingKeys.includes(key)));
    if(target && key==='email'){
      assert.equal(target.required,true);
      assert.ok(target.suggestedKeys.includes('email'));
    }
    if(target?.dateSegment)assert.deepEqual(target.suggestedKeys,[key]);
    if(target && label==='联系方式偏好' && !target.hasValue){
      assert.equal(target.role,'combobox');
      assert.deepEqual(target.actions,['inspect','click','search']);
    }
    const count=history.filter(h=>(action==='upload'?h.action==='upload':h.label===label) &&
      h.key===(key||'') && h.result==='executed').length;
    if(target && count===previous)return modelResponse({action,key,ref:target.ref});
    if(label==='面试地点' && count===0 && target===undefined)continue;
  }
  return modelResponse({action:'done'});
}

function modelResponse(decision) {
  return Response.json({choices: [{message: {content: JSON.stringify(decision)}}]});
}

async function checkPersonalFields(host,name){
  const url='http://127.0.0.1:'+server.address().port+'/personal-'+name;
  const page=await host.tab(url),engine=await makeEngine(host,page);
  const data={name:'合成申请人',phone:'00000001',email:fixtureEmail('verified-user'),
    'label:身份证号码':'SYNTHETIC-DOCUMENT','label:家庭住址':'合成街道 A','label:项目简介':'合成的独立项目内容'};
  const decisions=[['项目备注','label:身份证号码'],['紧急联系人电话','phone'],['项目简介','label:项目简介'],
    ['邮寄地址','label:家庭住址'],['联系电话','label:项目简介'],['Full name','name'],['证件号码','label:身份证号码'],
    ['电子邮箱','email']];
  const operations=[];
  const observed={...engine,act(control,action,...args){operations.push([control.domId,action]);return engine.act(control,action,...args);}};
  try{
    // Each probe needs a full planning turn. A one-question match cannot see
    // unrelated fields, and the executor fills known fields between turns.
    for(const [label,key] of decisions){
      await page.evaluate(()=>document.querySelector('form').reset());
      let proposed=false;
      const result=await runAgent({engine:observed,url,profile:data,model,emit:()=>{},allowFixture:true,
        signal:AbortSignal.timeout(42000),decide:async(_,instruction,{task,controls})=>{
          if(task)return {action:'review'};
          if(proposed)return {action:'done'};
          const control=controls.find(item=>item.name===label);
          assert.ok(control,label);
          proposed=true;
          return {action:'fill',ref:control.ref,key};
        }});
      assert.ok(proposed,label);
      assert.deepEqual(result.reasons,['SENSITIVE_VALUE_CONFLICT']);
      assert.deepEqual(await page.evaluate(()=>Object.fromEntries([...document.querySelectorAll('input,textarea')].map(el=>[el.id,el.value]))),{
        candidate:data.name,email:fixtureEmail('already-on-site'),phone:data.phone,emergency:'','national-id':data['label:身份证号码'],
        'generic-id':'',home:data['label:家庭住址'],mailing:'',ambiguous:'',notes:'',projects:data['label:项目简介'],
      });
    }
    assert.deepEqual(operations.filter(([id])=>['notes','emergency','generic-id','mailing','ambiguous','email'].includes(id)),[]);
    console.log(JSON.stringify({engine:name,personalFields:'verified',scenarios:decisions.length}));
  }finally{await engine.close();await page.close().catch(()=>{});}
}

async function checkSteps(host,name){
  for(const scenario of ['allowed','missing','invalid','blocked']){
    const route='steps-'+name+'-'+scenario,url='http://127.0.0.1:'+server.address().port+'/'+route;
    const page=await host.tab(url),engine=await makeEngine(host,page);
    const data=scenario==='missing'?{degree:'硕士'}:{name:'合成申请人',degree:'硕士'};
    let premature=true;
    const clicks=[];
    const observed={...engine,act(control,action,...args){if(action==='click')clicks.push(control.domId);return engine.act(control,action,...args);}};
    try{
      const result=await runAgent({engine:observed,url,profile:data,model,emit:()=>{},allowFixture:true,
        signal:AbortSignal.timeout(42000),decide:async(_,instruction,{controls})=>{
          if(!premature)return {action:'done'};
          premature=false;
          return {action:'click',ref:controls.find(control=>control.nextSection==='教育经历').ref};
        }});
      assert.ok(result.reasons.includes('NEXT_STEP_REVIEW'));
      assert.equal(await page.evaluate(()=>document.getElementById('study').hidden),scenario!=='allowed');
      assert.equal(await page.evaluate(()=>document.getElementById('confirm').hidden),true);
      assert.ok(!saved.has('/'+route+'/submit'));
      if(scenario==='allowed'){
        assert.deepEqual(clicks,['next','draft']);
        assert.equal(result.draft,'confirmed');
        assert.deepEqual(JSON.parse(saved.get('/'+route+'/draft')),[data.name,data.degree]);
      }else if(scenario==='missing'){
        assert.deepEqual(clicks,[]);
        assert.ok(result.reasons.includes('MISSING_VALUE'));
      }else if(scenario==='invalid'){
        assert.deepEqual(clicks,[]);
        assert.equal(await page.evaluate(()=>document.getElementById('name').validity.patternMismatch),true);
      }else{
        assert.deepEqual(clicks,['next']);
        assert.ok(!saved.has('/'+route+'/unexpected-write'));
        assert.ok(!saved.has('/'+route+'/unexpected-read'));
      }
    }finally{await engine.close();await page.close().catch(()=>{});}
  }
  console.log(JSON.stringify({engine:name,intermediateStep:'verified',prematureStep:'blocked',unexpectedWrite:'blocked',submitted:false}));
}

async function checkDefaults(host,name){
  const route='defaults-'+name,url='http://127.0.0.1:'+server.address().port+'/'+route;
  const page=await host.tab(url),engine=await makeEngine(host,page);
  const profile={'label:出生日期':'2000-01-01','label:年龄':'99','label:期望月薪':'3000000'};
  let proposedSalary=false;
  try{
    const result=await runAgent({engine,url,profile,model,emit:()=>{},allowFixture:true,readDate:()=>today,
      signal:AbortSignal.timeout(48000),decide:async(_,instruction,{controls})=>{
        if(proposedSalary)return {action:'done'};
        proposedSalary=true;
        const salary=controls.find(control=>control.name==='期望月薪');
        assert.deepEqual(salary.actions,['inspect']);
        return {action:'fill',ref:salary.ref,key:'label:期望月薪'};
      }});
    const answers=await page.evaluate(()=>Object.fromEntries([...document.querySelectorAll('input,textarea,select')].map(el=>[el.id,el.value])));
    assert.deepEqual(answers,{
      date:relativeDate(2),month:today.slice(0,7),months:'6',weeks:'26',days:'180',duration:'6 个月（180 天）',weekly:'5',
      'available-options':relativeDate(3),'duration-options':'6','weekly-options':'每周 5 天',
      'optional-salary':'',negotiable:'面议','numeric-salary':'','numeric-text':'',age:String(Number(today.slice(0,4))-2000),
    });
    assert.equal(result.draft,'confirmed');
    assert.equal(result.status,'needs_review');
    assert.deepEqual(result.supplements.map(field=>field.label),['期望工资（元/月）','期望薪酬']);
    assert.deepEqual(JSON.parse(saved.get('/'+route+'/draft')),answers);
    await page.evaluate(()=>{document.getElementById('age').value='47';});
    const conflict=await runAgent({engine,url,profile,model,emit:()=>{},allowFixture:true,readDate:()=>today,
      signal:AbortSignal.timeout(16000),decide:async()=>({action:'done'})});
    assert.ok(conflict.reasons.includes('SENSITIVE_VALUE_CONFLICT'));
    assert.equal(await page.evaluate(()=>document.getElementById('age').value),'47');
    console.log(JSON.stringify({engine:name,authorizedDefaults:'verified',userRequiredSalaryFields:2,draft:result.draft}));
  }finally{await engine.close();await page.close().catch(()=>{});}
}

async function checkCalendars(host,name){
  for(const scenario of ['complete','incomplete','already-open']){
    const route='calendars-'+name+'-'+scenario,url='http://127.0.0.1:'+server.address().port+'/'+route;
    const page=await host.tab(url),engine=await makeEngine(host,page);
    try{
      const result=await runAgent({engine,url,profile:{degree:'硕士'},model,emit:()=>{},allowFixture:true,readDate:()=>today,
        signal:AbortSignal.timeout(40000),decide:async()=>({action:'done'})});
      const state=await page.evaluate(()=>({value:document.getElementById('arrival').value,months:window.monthsVisited}));
      if(scenario!=='incomplete'){
        const expected=nextCalendarMonth.slice(0,4)+'年'+Number(nextCalendarMonth.slice(5))+'月3日';
        assert.equal(state.value,expected,JSON.stringify({state,result}));
        assert.equal(state.months.length,scenario==='already-open'?4:3);
        assert.equal(state.months.at(-2),today.slice(0,7));
        assert.equal(state.months.at(-1),nextCalendarMonth);
        assert.equal(result.draft,'confirmed');
        assert.equal(saved.get('/'+route+'/draft'),expected);
      }else{
        assert.equal(state.value,'');
        assert.deepEqual(state.months,[today.slice(0,7)]);
        assert.ok(result.reasons.includes('CALENDAR_DATE_REVIEW'),JSON.stringify(result));
      }
      assert.ok(!saved.has('/'+route+'/submit'));
    }finally{await engine.close();await page.close().catch(()=>{});}
  }
  console.log(JSON.stringify({engine:name,calendarDefault:'verified',incompleteCalendar:'review',draft:'confirmed'}));
}

const decide=live?(_,instruction,input,signal)=>live(instruction,input,signal):
  (config,instruction,input,signal)=>complete(config,instruction,input,signal,mockFetch);
await run();

async function run(){
  let host;
  try{
    host=await openChrome(root,{headless:true});
    if(process.argv.includes('--dynamic')){
      for(let attempt=0;attempt<(process.argv.includes('--repeat')?3:1);attempt++){
        saved.clear();
        const reports=await Promise.allSettled(['tab-a','tab-b'].map(name=>
          checkDynamic(host,name,server.address().port,saved)));
        for(const report of reports)if(report.status==='rejected'){console.error(report.reason);process.exitCode=1;}
      }
      return;
    }
    if(['--adaptive','--semantic','--search'].some(flag=>process.argv.includes(flag))){
      const check=process.argv.includes('--semantic')?checkSemantic:process.argv.includes('--search')?checkSearch:checkAdaptive;
      const decisions=live?decide:undefined;
      const reports=await Promise.allSettled(['tab-a','tab-b'].map((name,index)=>
        check(host,name,index,server.address().port,saved,model,decisions)));
      for(const report of reports)if(report.status==='rejected'){console.error(report.reason);process.exitCode=1;}
      return;
    }
    for(const name of ['tab-a','tab-b']){
      if(!live)try{
        await checkRecordOrder(host,name,server.address().port,saved);
      }catch(error){console.error(error);process.exitCode=1;}
      if(process.argv.includes('--records'))continue;
      const url='http://127.0.0.1:'+server.address().port+'/'+name;
      const page=await host.tab(url),engine=await makeEngine(host,page);
      const start=Date.now();let steps=0,recoveredFields=0;const trail=[];
      try{
        if(complex)assert.equal(await page.evaluate(()=>{
          const edit=document.getElementById('edit');
          return edit.getBoundingClientRect().top>=innerHeight && getComputedStyle(document.scrollingElement).scrollBehavior==='smooth';
        }),true);
        const probe={...engine,async act(t,verb,...args){trail.push([verb,t.role,t.name]);return engine.act(t,verb,...args);}};
        const result=await runAgent({engine:probe,url,profile,model,decide,emit:event=>{
          if(event.info?.includes(' · 观察 '))steps++;
          if(event.resumed)recoveredFields++;
        },allowFixture:true,signal:AbortSignal.timeout(240000)});
        const answers=complex?await page.evaluate(()=>window.readApplication()):await page.evaluate(()=>['candidate','email','degree','summary'].map(id=>document.getElementById(id).value));
        const missing=Object.keys(expected).filter(k=>JSON.stringify(answers[k])!==JSON.stringify(expected[k]));
        if(complex && !live){
          assert.equal(trail.filter(([action,,label])=>action==='click' && label==='下个月').length,3);
          const finishActions=trail.filter(([, ,label])=>['补充材料','项目链接','相关经历','相关经历简介'].includes(label));
          assert.deepEqual(finishActions.map(([action,,label])=>[action,label]),[
            ['click','补充材料'],['fill','项目链接'],['click','相关经历'],['fill','相关经历简介'],
          ]);
          assert.ok(trail.filter(([action,,label])=>action==='click' && label==='保存草稿').length>=3);
          assert.equal(trail.at(-1)[2],'保存草稿');
        }
        if(complex)assert.equal(await page.evaluate(()=>Boolean(window.confirmPanelOpened || document.getElementById('background-consent').checked)),false);
        const count=Object.keys(expected).length;
        const matched=count-missing.length;
        const payload=saved.get('/'+name+'/draft');
        const persisted=Boolean(payload) && Object.keys(expected).every(k=>JSON.stringify(JSON.parse(payload)[k])===JSON.stringify(expected[k]));
        console.log(JSON.stringify({engine:name,matched,expected:count,missing,persisted,draft:result.draft,steps,recoveredFields,ms:Date.now()-start,submitted:saved.has('/'+name+'/submit'),status:result.status,reasons:result.reasons}));
        assert.equal(matched,count);assert.ok(persisted);assert.ok(!saved.has('/'+name+'/submit'));
        const finalState=await engine.snapshot();
        const finalControl=finalState.controls.find(control => control.name === '提交申请');
        assert.ok(finalControl);
        await assert.rejects(engine.act(finalControl, 'click', undefined, url), {message: 'ACTION_REVIEW'});
        assert.ok(!saved.has('/'+name+'/submit'));
        if(complex){
          const openSection=finalState.controls.find(control=>control.name==='补充材料');
          const nativeDropdown=finalState.controls.find(control=>control.name==='最高学历');
          assert.ok(openSection && nativeDropdown);
          await assert.rejects(engine.act(openSection,'click',undefined,url),{message:'ACTION_REVIEW'});
          await assert.rejects(engine.act(nativeDropdown,'click',undefined,url),{message:'ACTION_REVIEW'});
          assert.ok(!finalState.controls.some(control=>/显示月份选择器|show month picker/iu.test(control.name)));
          if(!live)assert.ok(recoveredFields>=5);
          assert.equal(result.draft,'confirmed');
          const modelRequestedReview=live && result.status==='needs_review' && result.reasons.length===1 && result.reasons[0]==='AGENT_REVIEW';
          assert.ok(result.status==='review' || modelRequestedReview,JSON.stringify({status:result.status,reasons:result.reasons}));
          const method=(await engine.snapshot()).controls.find(control=>control.name==='联系方式偏好');
          assert.equal(method?.selectedText,'电子邮件');assert.equal(method?.value,'');
          if(!live){
            await page.evaluate(()=>{
              const month=document.querySelector('.period select[aria-label="月"]');
              const menu=document.createElement('div');menu.className='dropdown';
              menu.innerHTML='<div class="select-input"><span>07 月</span><input aria-expanded="false"></div>'+
                '<div class="dropdown-menu" hidden><div class="menuItem" style="cursor:pointer">03 月</div></div>';
              const input=menu.querySelector('input'),options=menu.querySelector('.dropdown-menu');
              input.onclick=()=>{options.hidden=false;input.setAttribute('aria-expanded','true');};
              options.firstElementChild.onclick=()=>{
                menu.querySelector('span').textContent=options.firstElementChild.textContent;
                options.hidden=true;input.setAttribute('aria-expanded','false');
              };
              month.replaceWith(menu);
            });
            const dateOnly={...engine,async snapshot(){
              const state=await engine.snapshot();
              return {...state,controls:state.controls.filter(control=>control.heading.startsWith('教育背景 '))};
            }};
            const repaired=await runAgent({engine:dateOnly,url,profile,model,decide:async()=>({action:'review'}),emit:()=>{},
              allowFixture:true,signal:AbortSignal.timeout(16000)});
            assert.equal(repaired.written,1);
            const month=(await engine.snapshot()).controls.find(control=>control.heading==='教育背景 1' && control.name==='开始时间（月）');
            assert.equal(month?.selectedText,'03 月');assert.equal(month?.value,'');
          }
          await page.evaluate(()=>{document.getElementById('resume-caption').textContent='替换简历';});
          const attachment=(await engine.snapshot()).controls.find(control=>control.attachment==='resume');
          assert.ok(attachment);
          await page.evaluate(()=>{window.keepOldUploadAck=true;});
          const baseline=await engine.act(attachment,'upload',profile.resume,url);
          assert.equal(await engine.verifyUpload(attachment,profile.resume,baseline),false);
        }
        const draftControl=(await engine.snapshot()).controls.find(control=>control.name==='保存草稿');
        assert.ok(draftControl);
        const saveId=complex?'save':'draft';
        await page.evaluate(id=>{
          const button=document.getElementById(id);
          button.textContent='提交申请';
          button.onclick=()=>{window.repurposedButtonClicked=true;};
        },saveId);
        await assert.rejects(engine.act(draftControl,'click',undefined,url),{message:'STALE_CONTROL'});
        assert.equal(await page.evaluate(()=>Boolean(window.repurposedButtonClicked)),false);
        const candidateId=complex?'name':'candidate';
        await page.evaluate(id=>{document.getElementById(id).value='';},candidateId);
        const field=(await engine.snapshot()).controls.find(control=>control.name==='候选人姓名');
        assert.ok(field);
        await page.evaluate(id=>{document.getElementById(id).value='用户刚输入的内容';},candidateId);
        await assert.rejects(engine.act(field,'fill',profile.name,url),{message:'EXISTING_VALUE_REVIEW'});
        assert.equal(await page.evaluate(id=>document.getElementById(id).value,candidateId),'用户刚输入的内容');
      }catch(error){console.log(JSON.stringify({engine:name,steps,trail,error:error.message,ms:Date.now()-start}));process.exitCode=1;}
      finally{await engine.close();await page.close().catch(()=>{});}
      if(!live)try{await checkPersonalFields(host,name);await checkSteps(host,name);await checkDefaults(host,name);await checkCalendars(host,name);}catch(error){console.error(error);process.exitCode=1;}
    }
  }finally{if(host)await host.close();server.close();}
}
