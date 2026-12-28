import path from 'node:path';
import { spawn } from 'node:child_process';
import { complete, presets } from '../model.mjs';
import { checkPackage } from '../check-package.mjs';

// Used by the explicit live tests. No credentials in command-line arguments,
// logs, renderer state or error messages. Normal regression tests pass only
// their isolated LOCALAPPDATA directory to the helper.
export async function profileRequest(executable,request,environment){
  const child=spawn(executable,['--profile-request'],{env:environment,windowsHide:true,stdio:['pipe','pipe','ignore']});
  let output='';
  child.stdout.setEncoding('utf8').on('data',chunk=>{output+=chunk;});
  const closed=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);});
  child.stdin.end(JSON.stringify(request));
  if(await closed!==0)throw Error('PROFILE_HELPER_FAILED');
  let data;
  try{data=JSON.parse(output);}catch{throw Error('PROFILE_HELPER_RESPONSE');}
  if(data?.ok!==true)throw Error('PROFILE_HELPER_RESPONSE');
  return data.values;
}

export async function officialGPT(executable){
  const {gpt}=await profileRequest(executable,{action:'loadModels',slot:0},process.env);
  let config;
  try{config=JSON.parse(gpt);}catch{throw Error('LIVE_GPT_CONFIG');}
  if(!config?.key || config.format!=='openai' || config.model!==presets.gpt.model ||
    config.endpoint!==presets.gpt.endpoint || config.endpoint!=='https://api.openai.com/v1/chat/completions')
    throw Error('LIVE_GPT_CONFIG');
  return config;
}

// All source-level live tests share the same opt-in, package and endpoint checks.
export async function liveDecision(args){
  const candidate=args.find(value=>!value.startsWith('--'));
  if(!args.includes('--live-gpt') || !candidate || path.basename(candidate)!=='CareerDesk.exe')
    throw Error('LIVE_DESKTOP_PATH');
  const executable=path.resolve(candidate);
  await checkPackage(path.dirname(executable));
  const config=await officialGPT(executable);
  const fetcher=(url,request)=>{
    if(url!==config.endpoint || request.redirect!=='error' || JSON.parse(request.body).reasoning_effort!=='low')
      throw Error('UNEXPECTED_MODEL_REQUEST');
    return fetch(url,request);
  };
  return (system,input,signal)=>complete(config,system,input,signal,fetcher);
}

// Test double only. Never bundled. Limit the answer to one observed control
// and a key offered by the agent for the current education row.
export function testDecision(observation){
  if(observation.test)return {ok:true};
  if(observation.task==='fieldContext')return {decisions:observation.items.map(({ref,kind,firstOption})=>({
    ref,decision:kind==='document'?'current':kind==='requirement'?'optional':'applicant',
    ...(firstOption?{first:firstOption==='选择'?'placeholder':'value'}:{})
  }))};
  if(observation.task==='explore'){
    const target=observation.targets[0];
    if(!target)return {action:'done'};
    const expected=new Map([['日常使用最多的编程语言','最常用的编程语言'],['请简述使用该语言的项目实践','常用编程语言项目实践']]);
    const key=target.keys.find(id=>observation.fields[id]==='label:'+(expected.get(target.name) || target.name));
    const action=target.actions.find(name=>['reveal','open','choose','fill','search','scroll','wait','inspect'].includes(name))||'defer';
    return {action,ref:target.ref,key};
  }
  if(observation.task==='section'){
    const category=observation.heading==='求学轨迹'?'教育经历':observation.heading==='Honors and distinctions'?'竞赛获奖':'';
    return category?{action:'section',category}:{action:'review'};
  }
  if(observation.task==='aliases')return {aliases:Object.fromEntries(observation.options.map(label=>[label,({
    'CET-4':['大学英语四级'],'CET-6':['大学英语六级'],'TEM-4':['英语专业四级'],'TEM-8':['英语专业八级'],
    'Full-time':['全职'],'Part-time':['兼职'],'Remote':['远程办公'],'On-site':['现场办公'],
  })[label] || []]))};
  if(observation.task!=='match')return {action:'done'};
  const [control]=observation.controls;
  if(control.groupLabel==='请选择你熟练使用的软件工具' && observation.fields.includes('label:熟练掌握的工具'))
    return {action:'match',key:'label:熟练掌握的工具',ref:control.ref};
  if(control.name==='预计取得毕业证和学位证的月份' && observation.fields.includes('label:预计获取双证时间'))
    return {action:'match',key:'label:预计获取双证时间',ref:control.ref};
  const field=new Map([
    ['在这一阶段就读的高校全称','学校名称'],
    ['列举你在校期间修读的核心课程','主要课程'],
  ]).get(control.name);
  const keys=observation.fields.filter(key=>key.endsWith('].'+field) ||
    field==='主要课程' && key.endsWith('].主修 / 相关课程（成绩单）'));
  return field && keys.length===1?{action:'match',key:keys[0],ref:control.ref}:{action:'review'};
}

// Vary the already mounted diagnostic form. These additional questions share
// its lifecycle but use native controls and a separate DOM readback.
export function revealAdditionalQuestions(){
  for(const label of document.querySelectorAll('.apply-field > .title span span')){
    if(label.textContent==='预计获取双证时间')label.textContent='预计取得毕业证和学位证的月份';
  }
  for(const title of document.querySelectorAll('.apply-block > .blockTitle')){
    const names={'教育背景':'求学轨迹','获奖经历':'Honors and distinctions'};
    const text=title.firstChild;
    if(names[text.textContent])text.textContent=names[text.textContent];
  }
  const panel=document.createElement('details');
  panel.id='more-questions';
  panel.innerHTML=`<summary>展开更多申请信息</summary>
    <label for="employment">用工形式</label>
    <select id="employment" required>
      <option value="">请选择</option><option value="disabled" disabled>Full-time</option>
      <option value="part">Part-time</option><option value="full">Full-time</option>
    </select>
    <fieldset id="arrangement" hidden aria-required="true"><legend>办公形式</legend>
      <label><input type="radio" name="office" value="site">On-site</label>
      <label><input type="radio" name="office" value="remote">Remote</label>
    </fieldset>
    <fieldset aria-required="true"><legend>请选择你熟练使用的软件工具</legend>
      <label><input type="checkbox" value="Git" hidden>Git</label>
      <label><input type="checkbox" value="Excel" hidden>Excel</label>
      <label><input type="checkbox" value="Docker" hidden>Docker</label>
    </fieldset>
    <label for="languages">编程语言</label><select required multiple id="languages">
      <option>Rust</option><option>Go</option><option>Python</option>
    </select>
    <div id="extra-note" role="textbox" contenteditable="true" aria-label="补充说明"></div>
    <label><input id="consent" type="checkbox">同意接收营销推送</label>
    <label>不可编辑字段<input id="disabled" disabled></label>`;
  document.querySelector('.apply-blocks').prepend(panel);
  panel.querySelector('#employment').addEventListener('change',event=>{
    window.changedEmployment=event.target.value;
    if(event.target.value==='full')setTimeout(()=>{panel.querySelector('#arrangement').hidden=false;},500);
  });
}

export function varyOptions(){
  const select=document.querySelector('#employment');
  select.insertBefore(select.querySelector('[value=full]'),select.querySelector('[value=part]'));
}

export function questionResults(){
  const panel=document.querySelector('#more-questions');
  return {
    expanded:panel.open,employment:window.changedEmployment,
    office:panel.querySelector('input[name=office]:checked')?.value,
    tools:[...panel.querySelectorAll('input[type=checkbox]:checked')].map(el=>el.value),
    languages:[...panel.querySelector('#languages').selectedOptions].map(el=>el.text),
    note:panel.querySelector('#extra-note').textContent,unchanged:!panel.querySelector('#disabled').value,
    consent:panel.querySelector('#consent').checked,
  };
}

export const extraFacts={'label:用工形式':'全职','label:办公形式':'远程办公','label:熟悉的工具':'Git、Docker',
  'label:预计答辩时间':'2027-05',
  'label:熟练掌握的工具':'Git、Docker',
  'label:编程语言':'Rust、Python','label:补充说明':'此处仅用于测试动态显示的问卷。','label:不可编辑字段':'不应写入'};
export const extraExpected={expanded:true,employment:'full',office:'remote',tools:['Git','Docker'],
  languages:['Rust','Python'],note:extraFacts['label:补充说明'],unchanged:true,consent:false};
