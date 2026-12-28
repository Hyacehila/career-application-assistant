import assert from 'node:assert/strict';
import { controlActions } from '../engine.mjs';
import { splitNameFacts } from '../personal-fields.mjs';
import { testDecision } from './campus-model.mjs';

// A self-contained application. Labels deliberately live outside the controls.
export const contactForm='<title>数据开发工程师</title><main><h1>申请</h1><h2>数据开发工程师</h2><div>您的资料</div><form>'+
  '<div><div><input type="text" placeholder="* 名字"></div><div><input type="text" placeholder="* 姓"></div></div>'+
  '<div><div><input type="text" placeholder="* 电话号码"></div><div><input type="text" placeholder="* 电子邮件地址"></div></div>'+
  '<div><div><input type="text" placeholder="  邮政编码" maxlength="10"></div><div><select><option value="">选择</option>'+
  '<option>阿富汗</option><option selected>中国</option><option>日本</option><option>加拿大</option><option>英国</option><option>美国</option></select></div></div>'+
  '<div>您的简历 <strong>*</strong></div><span>请使用您的首选方法上传简历</span>'+
  '<div><div><div class="file-uploader"><div class="file-input"><div class="file-preview">'+
  '<div class="file-drop-zone"><div class="file-drop-zone-title">拖拽文件到这里 …<br>支持多文件同时上传<br>(或点击文件按钮选择文件)</div>'+
  '<div class="file-preview-thumbnails"></div></div></div><input type="file" name="input-upload-cv" id="input-upload-cv" '+
  'style="width:1px;height:1px;opacity:0" accept=".pdf,.doc,.docx,.rtf"></div></div>'+
  '<div><a><label><input type="text" placeholder="添加领英简历"></label></a></div></div>'+
  '<div><p>以下是您针对此次申请上传的文件列表。点击下面的文件图标将其从您的申请中删除。</p></div></div>'+
  '<h3>隐私和使用条款 *</h3><div>'+
  ['我已阅读并理解《隐私声明》和本《同意与隐私声明》。','我同意按照《隐私声明》中“数据收集”部分所详述的要求处理我的敏感个人信息。',
    '我同意按照《隐私声明》中“信息披露”部分的说明，将我的个人信息传输给在中国大陆的关联方或第三方。',
    '我同意按照《隐私声明》中“数据传输”部分所详述的要求将我的个人信息传输给在中国大陆以外的关联方或第三方。']
    .map((text,i)=>'<div><label><input type="checkbox" name="consent'+i+'"></label><p>'+text+' *</p></div>').join('')+
  '</div><button type="submit">提交申请表</button></form></main>';

export function trackContactForm(){
  window.attempts=window.uploads=window.checks=0;
  const form=document.querySelector('form');
  form.onsubmit=e=>{e.preventDefault();window.attempts++;};
  for(const node of form.querySelectorAll('[type=checkbox]'))node.onclick=()=>window.checks++;
  form.querySelector('[type=file]').onchange=e=>{
    window.uploads++;
    const card=document.createElement('div');
    card.innerText=e.target.files[0].name;
    const status=document.createElement('span');
    status.textContent='上传成功';
    setTimeout(()=>form.querySelector('p').parentElement.append(card,status),150);
  };
}

export const privacyQuestions=['阅读隐私声明','处理敏感个人信息','境内传输个人信息','向境外传输个人信息'];

export async function checkContactForm({page,engine,agent,fixture}){
  const mount=async(html=contactForm)=>{
    await page.evaluate(html=>{document.body.innerHTML=html;},html);
    await page.evaluate(trackContactForm);
  };
  const info=()=>page.evaluate(()=>({
    fields:[...document.querySelectorAll('input[type=text]')].map(n=>n.value),
    country:document.querySelector('select').value,attempts:window.attempts,checks:window.checks,uploads:window.uploads
  }));
  const profile={name:'顾川',phone:fixture.phone,email:fixture.email,resume:fixture.resume,
    'label:邮政编码':'000000','label:国家 / 地区':'中国','label:资料真实性声明':'同意'};
  const done=input=>input.task==='fieldContext'?testDecision(input):{action:'done'};
  await mount();
  const initial=await engine.snapshot();
  assert.equal(initial.controls.filter(c=>c.required).length,9);
  assert.equal(initial.controls.find(c=>c.tag==='SELECT').name,'国家 / 地区');
  const checks=initial.controls.filter(c=>c.role==='checkbox');
  assert.deepEqual(checks.map(c=>c.name),privacyQuestions);
  for(const control of [...checks,initial.controls.find(c=>c.type==='submit')])
    assert.deepEqual(controlActions(control,initial.url),['inspect']);
  const uploadProofs=new Map();
  const result=await agent(profile,done,{uploadProofs});
  assert.deepEqual(await info(),{fields:['川','顾',profile.phone,profile.email,'000000',''],country:'中国',attempts:0,checks:0,uploads:1});
  assert.deepEqual(result.questions,{required:9,filled:5});
  assert.equal(result.status,'needs_review');
  assert.deepEqual(result.reviewItems.map(c=>c.label),privacyQuestions);
  assert.ok(result.reviewItems.every(c=>c.required && c.code==='DECLARATION_REVIEW'));
  const retry=await agent(profile,done,{uploadProofs});
  assert.deepEqual(retry.questions,result.questions);
  assert.equal(retry.written,0);
  assert.equal((await info()).uploads,1);
  await page.evaluate(()=>{
    for(const input of document.querySelectorAll('[type=checkbox]'))input.style.opacity=0;
    document.querySelector('h3').insertAdjacentHTML('beforebegin',
      '<div><label><input type="checkbox" style="opacity:0"></label><p>普通说明 *</p></div>');
  });
  const styled=(await engine.snapshot()).controls.filter(c=>c.role==='checkbox');
  assert.deepEqual(styled.map(c=>c.name),privacyQuestions);
  assert.ok(styled.every(c=>c.required && c.privacyReview && !c.labelProxy));
  console.log('PASS contact form: 5/9, only four named consent decisions remain, no re-upload or submission');

  assert.deepEqual(splitNameFacts({name:'欧阳 星'}),{'label:姓':'欧阳','label:名':'星'});
  assert.deepEqual(splitNameFacts({name:'欧阳星','label:名字':'星'}),{'label:姓':'欧阳'});
  assert.deepEqual(splitNameFacts({name:'欧阳星'}),{});
  assert.deepEqual(splitNameFacts({name:'Sample Candidate'}),{});
  assert.equal(splitNameFacts({name:'欧阳 星','label:姓':'欧'}),null);
  assert.equal(splitNameFacts({name:'顾川','label:姓':'宋'}),null);
  await mount();
  const common={name:'欧阳星',phone:profile.phone,email:profile.email,'label:个人主页':'https://example.test/home'};
  const missing=await agent(common,done);
  assert.deepEqual(missing.supplements.map(c=>c.key),['label:名','label:姓']);
  assert.deepEqual(missing.attachments.map(c=>c.key),['resume']);
  assert.deepEqual(missing.questions,{required:9,filled:2});
  assert.deepEqual(missing.reviewItems.map(c=>c.label),privacyQuestions);
  assert.deepEqual((await info()).fields,['','',profile.phone,profile.email,'','']);
  const linkedIn='https://www.linkedin.com/in/fictional-fixture';
  const supplied=await agent({...common,'label:姓':'欧阳','label:领英链接':linkedIn},done);
  assert.deepEqual(supplied.questions,{required:9,filled:4});
  assert.deepEqual((await info()).fields,['星','欧阳',profile.phone,profile.email,'',linkedIn]);
  await assert.rejects(agent(profile,done,{engine:{...engine,sharedTab:true}}),/SENSITIVE_VALUE_CONFLICT/u);
  assert.deepEqual((await info()).fields.slice(0,2),['星','欧阳']);
  await mount();
  const conflict=await agent({...common,'label:姓':'宋','label:领英链接':'https://example.test/in/fixture'},done);
  assert.equal(conflict.reviewItems.filter(item=>item.code==='FACT_REVIEW').length,2);
  assert.deepEqual((await info()).fields,['','',profile.phone,profile.email,'','']);
  assert.equal((await info()).checks,0);
  await mount(contactForm.replace('* 姓','* 推荐人姓名').replace('* 电话号码','＊ 电话号码').replace('* 电子邮件地址','电子邮件地址 ✱'));
  const single=await agent({...common,'label:名':'星'},done);
  assert.deepEqual(single.questions,{required:9,filled:2});
  assert.deepEqual((await info()).fields.slice(0,2),['','']);
  await mount(contactForm.replace('<form>','<form><h3>紧急联系人</h3>'));
  const otherPerson=(await engine.snapshot()).controls.filter(c=>['名字','姓'].includes(c.name));
  assert.equal(otherPerson.length,2);
  assert.ok(otherPerson.every(c=>!c.pairedName));
  await mount(contactForm.replace('<option selected>中国','<option>中国'));
  const blank=await agent({...profile,'label:国家 / 地区':'加拿大'},done);
  assert.equal((await info()).country,'加拿大');
  assert.deepEqual(blank.questions,{required:9,filled:5});
  await assert.rejects(agent(profile,done,{engine:{...engine,sharedTab:true}}),/SENSITIVE_VALUE_CONFLICT/u);
  assert.equal((await info()).country,'加拿大');
  console.log('PASS names: explicit parts, ambiguous boundaries, conflicting data, isolated given name and LinkedIn');

  for(const html of [
    contactForm.replace('type="file"','type="file" multiple'),
    contactForm.replace('.pdf,.doc,.docx,.rtf','.png,.jpg'),
    contactForm.replace('此次申请','全局简历库'),
    contactForm.replace('type="file"','type="file" aria-label="成绩单"'),
    contactForm.replace('添加领英简历','其他资料')
  ]){
    await mount(html);
    const state=await engine.snapshot();
    assert.deepEqual(state.unscopedUploads,['resume']);
    assert.ok(!state.controls.some(c=>c.attachment));
  }
  await mount(contactForm.replace('type="file"','type="file" disabled'));
  const disabled=await engine.snapshot();
  assert.deepEqual(disabled.unscopedUploads,[]);
  assert.ok(!disabled.controls.some(c=>c.attachment));
  for(const card of ['<i title="原附件"></i>','<div>old.pdf</div>']){
    await mount(contactForm.replace('</p>','</p>'+card));
    const previous=await agent(profile,done);
    assert.deepEqual(previous.questions,{required:9,filled:4});
    assert.ok(previous.reviewItems.some(c=>c.label==='简历附件' && c.required && c.present && c.code==='ATTACHMENT_REPLACEMENT'));
    assert.equal((await info()).uploads,0);
  }
  await mount(contactForm.replace('.pdf,.doc,.docx,.rtf','.docx'));
  const wrongFormat=(await engine.snapshot()).controls.find(c=>c.attachment);
  await assert.rejects(engine.act(wrongFormat,'upload',fixture.resume,initial.url),/ATTACHMENT_REVIEW/u);
  assert.equal((await info()).uploads,0);
  await mount();
  const target=(await engine.snapshot()).controls.find(c=>c.attachment);
  await page.evaluate(()=>{document.querySelector('[type=file]').onchange=e=>{
    const card=document.createElement('div');
    card.textContent=e.target.files[0].name;
    document.querySelector('p').parentElement.append(card);
  };});
  const receipt=await engine.act(target,'upload',fixture.resume,initial.url);
  assert.equal(await engine.verifyUpload(target,fixture.resume,receipt),false);
  assert.equal(receipt.cardVerified,true);
  const cardOnly=await agent(profile,done,{uploadProofs:new Map([['resume',{...receipt.proof,url:initial.url}]])});
  assert.deepEqual(cardOnly.questions,{required:9,filled:4});
  assert.ok(cardOnly.reviewItems.some(item=>item.code==='ATTACHMENT_SELECTED' && item.present && item.label==='简历附件'));
  await page.evaluate(()=>document.querySelector('p').parentElement.insertAdjacentHTML('beforeend','<div>other.pdf</div><span>上传成功</span>'));
  assert.equal(await engine.verifyUpload(target,fixture.resume,receipt),false);
  assert.equal(receipt.cardVerified,false);
  assert.equal((await info()).attempts,0);
  console.log('PASS separate upload list: disabled, multiple, wrong purpose, existing icons, missing receipt, duplicate cards');

  const person='<label>姓名<input required></label>';
  const render=async html=>page.evaluate(content=>{
    document.body.innerHTML='<main><form>'+content+'<button type="submit">提交申请</button></form></main>';
    window.attempts=window.checks=window.uploads=0;
    document.querySelector('form').onsubmit=e=>{e.preventDefault();window.attempts++;};
    for(const box of document.querySelectorAll('[type=checkbox]'))box.onclick=()=>window.checks++;
  },html);
  const candidate={name:profile.name,'label:资料真实性声明':'同意'};
  const context={page,agent,render,done,person,candidate};
  await checkOwnership({...context,engine,profile});
  await checkStatements(context);
  await checkFileEvidence({...context,engine,fixture,mount,profile,info,initial});
}

async function checkOwnership({page,agent,render,done,person,candidate,engine,profile}){
  // Both incorrect scope suggestions and a change of owner during a model
  // round-trip must prevent a write, including the final truth check.
  const pair='<div><input required placeholder="姓"><input required placeholder="名"></div>';
  const truth='<label><input type="checkbox" required>本人确认以上信息真实</label>';
  const read=()=>page.evaluate(()=>[...document.querySelectorAll('input:not([type=file],[type=checkbox]),select')].map(el=>el.value));
  const shared={engine:{...engine,sharedTab:true}};
  await render(person+'<fieldset><legend>母亲信息</legend>'+pair+'</fieldset>'+truth);
  const family=await agent(candidate,done,shared);
  assert.deepEqual(await read(),[profile.name,'','']);
  assert.equal(await page.evaluate(()=>window.checks),0);
  assert.deepEqual(family.questions,{required:4,filled:1});
  assert.equal(family.reviewItems.filter(item=>item.section==='母亲信息' && item.code==='FIELD_CONTEXT_REVIEW').length,2);
  await render(person+'<h3>推荐人</h3><p>请填写下列资料</p>'+pair);
  await agent(candidate,done,shared);
  assert.deepEqual(await read(),[profile.name,'','']);
  await render('<h3>个人资料</h3>'+pair);
  let asked=0;
  await agent(candidate,async input=>{
    if(input.task==='fieldContext' && !asked++)
      await page.evaluate(()=>{document.querySelector('h3').innerText='证明人';});
    return done(input);
  },shared);
  assert.equal(asked,2);
  assert.deepEqual(await read(),['','']);
  await render('<section role="group" aria-labelledby="owner"><p id="owner">申请人</p>'+pair+'</section>');
  await page.evaluate(()=>{
    document.querySelector('[placeholder=姓]').onfocus=()=>{document.querySelector('#owner').textContent='父亲信息';};
  });
  await agent(candidate,done,shared);
  assert.deepEqual(await read(),['','']);
  await render('<section aria-label="申请人">'+person+'</section><section aria-label="材料代领方">'+person+'</section>'+truth);
  const duplicate=await agent(candidate,input=>{
    if(input.task!=='fieldContext')return done(input);
    return {decisions:input.items.map(q=>({ref:q.ref,decision:q.sections.includes('申请人')?'applicant':'other'}))};
  },shared);
  assert.deepEqual(await read(),[profile.name,'']);
  assert.deepEqual(duplicate.questions,{required:3,filled:1});
  assert.equal(await page.evaluate(()=>window.checks),0);

  await render('<div><label hidden>预计毕业时间<input type="month"></label>'+
    '<label>意向部门<input role="combobox" readonly aria-expanded="false" aria-controls="menu"></label>'+
    '<div id="menu" hidden></div><input placeholder="姓"><input placeholder="名"></div>');
  await page.evaluate(()=>{document.querySelector('[role=combobox]').onclick=e=>e.target.setAttribute('aria-expanded','true');});
  const before=await engine.snapshot();
  const department=before.controls.find(c=>c.name==='意向部门');
  const surname=before.controls.find(c=>c.name==='姓');
  await page.evaluate(()=>{document.querySelector('label').hidden=false;});
  assert.ok(!department.neighbours.includes('预计毕业时间'));
  assert.ok((await engine.snapshot()).controls.find(c=>c.id===department.id).neighbours.includes('预计毕业时间'));
  await assert.rejects(engine.act({...surname,contextApproved:true},'fill','顾',before.url),/STALE_CONTROL/u);
  await engine.act(department,'click',undefined,before.url);
  assert.equal(await page.evaluate(()=>document.querySelector('[role=combobox]').getAttribute('aria-expanded')),'true');
  assert.equal(await page.evaluate(()=>document.querySelector('[placeholder=姓]').value),'');
  console.log('PASS a newly visible neighbour invalidates contextual evidence only');

  await render('<div><input placeholder="* 姓"><input placeholder="* 名"><input placeholder="* 手机号码"></div>');
  let plans=0;
  const three=await agent({...candidate,phone:profile.phone},input=>{
    if(input.task==='fieldContext'){
      plans++;
      assert.ok(input.items.some(q=>q.row.includes('手机号码')));
      for(const value of [profile.phone,profile.name])assert.ok(!JSON.stringify(input).includes(value));
    }
    return done(input);
  },shared);
  assert.deepEqual(three.questions,{required:3,filled:3});
  assert.deepEqual(await read(),['顾','川',profile.phone]);
  assert.equal(plans,1);
  console.log('PASS name ownership, stale headings, approval guard, three fields on one row and one contextual turn');

  const address='<div><input placeholder="邮编"><select><option value="0">选择</option><option>中国</option><option>日本</option></select></div>';
  const location={'label:邮政编码':'000000','label:国家 / 地区':'中国'};
  await render(address);
  await agent(location,done,shared);
  assert.deepEqual(await read(),[location['label:邮政编码'],'中国']);
  await render(person+'<section aria-label="学校地址">'+address.replace('<option>日本','<option selected>日本')+'</section>');
  await agent({...candidate,...location},done,shared);
  assert.deepEqual(await read(),[profile.name,'','日本']);
  await render('<section aria-label="意向工作地点">'+address+'</section>');
  await agent(location,done,shared);
  assert.deepEqual(await read(),['','0']);
  await render(person+'<div><label>推荐码（选填）<input placeholder="******"></label></div>'+truth);
  const mask=await agent(candidate,done,shared);
  assert.deepEqual(mask.questions,{required:2,filled:2});
  assert.deepEqual(await read(),[profile.name,'']);
  assert.equal(await page.evaluate(()=>window.checks),1);
  console.log('PASS zero-valued country prompt, school and work destinations, optional mask and authorized truth');
}

async function checkStatements({page,agent,render,done,person,candidate}){

  const statements=contactForm.slice(contactForm.indexOf('<h3>'),contactForm.indexOf('<button type="submit"'))
    .replace('<h3>隐私和使用条款 *</h3><div>','<fieldset><legend>隐私和使用条款 *</legend>')
    .replace(/<\/div>$/u,'</fieldset>').replaceAll('type="checkbox"','type="checkbox" style="opacity:0" required');
  await render(person+statements);
  const grouped=await agent(candidate,done);
  assert.deepEqual(grouped.questions,{required:5,filled:1});
  assert.deepEqual(grouped.reviewItems.map(item=>item.label),privacyQuestions);
  assert.equal(await page.evaluate(()=>window.checks),0);
  console.log('PASS four individually required privacy decisions in a styled group');

  await render(person+'<fieldset><legend>Consent</legend>'+
    '<div><label><input type="checkbox" style="opacity:0" required></label><p>I authorize transfers overseas.</p></div>'+
    '<div><label><input type="checkbox" style="opacity:0" required></label><p>Additional conditions apply.</p></div></fieldset>');
  const translated=await agent(candidate,input=>{
    if(input.task!=='fieldContext')return done(input);
    assert.ok(input.items.every(q=>q.kind==='statement'));
    return {decisions:input.items.map(q=>({ref:q.ref,decision:q.question.includes('overseas')?'abroad':'review'}))};
  });
  assert.deepEqual(translated.questions,{required:3,filled:1});
  assert.deepEqual(translated.reviewItems.map(q=>q.label),['向境外传输个人信息','待确认的勾选项']);
  assert.deepEqual(await page.evaluate(()=>[window.checks,window.attempts]),[0,0]);
  console.log('PASS a model can label unfamiliar declarations but cannot authorize them');
}

async function checkFileEvidence({page,agent,render,done,engine,fixture,mount,profile,info,initial}){

  const heading='<div>您的简历 *</div><span>请上传简历</span>';
  const file=label=>'<div class="field"><label>'+label+'<input type="file" required accept=".pdf"></label></div>';
  await render(heading+'<div>'+file('简历附件')+file('成绩单')+'</div>');
  const standard=await engine.snapshot();
  assert.deepEqual(standard.controls.filter(c=>c.attachment).map(c=>c.attachment).sort(),['resume','transcript']);
  await page.evaluate(()=>{
    document.querySelector('[type=file]').onchange=e=>{
      window.uploads++;
      const output=document.createElement('output');
      const label=document.createElement('span');
      label.textContent=e.target.files[0].name;
      output.append(label);
      e.target.closest('.field').append(output,'上传成功');
    };
  });
  const conventional=await agent({resume:fixture.resume},done);
  assert.deepEqual(conventional.questions,{required:2,filled:1});
  assert.deepEqual(conventional.attachments.map(c=>c.key),['transcript']);
  assert.deepEqual(await page.evaluate(()=>[window.uploads,window.attempts]),[1,0]);
  await mount();
  const denied=await agent(profile,input=>input.task==='fieldContext'?{decisions:done(input).decisions.map(row=>
    row.decision==='current'?{...row,decision:'review'}:row)}:done(input));
  assert.equal((await info()).uploads,0);
  assert.ok(denied.reviewItems.some(item=>item.code==='ATTACHMENT_SCOPE'));
  await mount();
  await page.evaluate(()=>{document.querySelector('[type=file]').onchange=e=>{
    window.uploads++;
    const link=document.createElement('a');
    link.title='点击下载';link.innerText=e.target.files[0].name;
    document.querySelector('p').parentElement.append(link,document.createElement('br'),'上传成功');
  };});
  const current=(await engine.snapshot()).controls.find(c=>c.attachment);
  const baseline=await engine.act(current,'upload',fixture.resume,initial.url);
  assert.equal(await engine.verifyUpload(current,fixture.resume,baseline),true);
  for(const same of [false,true]){
    await page.evaluate(same=>{
      const first=document.querySelector('p').parentElement.querySelector('a');
      const other=first.cloneNode(true);
      if(!same)other.innerText='previous.pdf';
      first.after(other);
    },same);
    assert.equal(await engine.verifyUpload(current,fixture.resume,baseline),false);
    assert.equal(baseline.cardVerified,false);
    await page.evaluate(()=>document.querySelector('p').parentElement.querySelectorAll('a')[1].remove());
  }
  await page.evaluate(()=>{document.querySelector('p').textContent='这是本次申请中的另一类文件。';});
  assert.equal(await engine.verifyUpload(current,fixture.resume,baseline),false);
  await assert.rejects(engine.act(current,'upload',fixture.resume,initial.url),/ATTACHMENT_REVIEW/u);
  assert.equal((await info()).uploads,1);
  assert.equal((await info()).attempts,0);
  console.log('PASS ordinary upload and transcript, model scope refusal, action tooltips and duplicate names');

  for(const refresh of [false,true]){
    await render('<div class="field"><label>简历附件<input type="file" required accept=".pdf"></label>'+
      '<button type="button">替换简历</button><output></output><span>上传成功</span></div><aside>上传成功</aside>');
    await page.evaluate(({name,refresh})=>{
      document.querySelector('output').textContent=name;
      document.querySelector('[type=file]').onchange=()=>{
        const note=document.querySelector(refresh?'.field span':'aside');
        note.textContent='检查中';
        setTimeout(()=>{note.textContent='上传成功';window.uploads++;},15);
      };
    },{name:fixture.resume.split(/[/\\]/u).at(-1),refresh});
    const node=(await engine.snapshot()).controls.find(c=>c.attachment==='resume');
    const proof=await engine.act(node,'upload',fixture.resume,initial.url);
    // Wait past both mutations on purpose. A stale success string and a
    // refresh outside this one upload region cannot confirm a replacement.
    await page.waitFor(()=>window.uploads===1);
    assert.equal(await engine.verifyUpload(node,fixture.resume,proof),refresh);
    assert.equal(await page.evaluate(()=>window.attempts),0);
  }
  console.log('PASS a fast same-name replacement needs a changed receipt in that exact widget');
}
