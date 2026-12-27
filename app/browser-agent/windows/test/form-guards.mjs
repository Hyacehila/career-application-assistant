import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openChrome } from '../chrome.mjs';
import { makeEngine } from '../engine.mjs';
import { inspectForm } from '../form-tools.mjs';
import { runAgent,supplementalKeys,labelRedactor } from '../agent.mjs';
import { practiceURL,sampleProfile,discardSample } from '../practice/sample.mjs';
import { drivePicker } from '../picker.mjs';
import { inputValue, matchingChoices, sameBirthMonth } from '../choices.mjs';
import { normalizeEducation } from '../education.mjs';
import { experiencePlan, existingExperienceOrder } from '../experiences.mjs';
import { prefillComparison } from '../personal-fields.mjs';
import { checkContactForm } from './contact-form.mjs';

const host=await openChrome(await mkdtemp(path.join(tmpdir(),'careerdesk-controls-')),{headless:true});
const url=practiceURL(),page=await host.tab(url);
const engine=await makeEngine(host,page);
const testAddress=slot=>['sample-'+slot,'example.test'].join('@');
const sample={'label:创作方向':'交互设计','label:常用工具':'Git、Docker、Rust、Go','label:作品分享':'https://example.test/portfolio',
  'label:自学时长':'6','label:可面试月份':'2027-06',phone:'00000000002',email:testAddress('a')};
const profileKeys=new Map(Object.keys(sample).map(key=>[key.slice(6),key]));
const byName=(input,name)=>Object.keys(input.fields).find(id=>input.fields[id]===profileKeys.get(name));
function answer(input){
  const target=input.targets[0];
  if(process.argv.includes('--trace'))console.log(target.name,target.actions,target.keys.map(id=>input.fields[id]),input.recent.at(-1));
  const key=byName(input,target.name);
  return {action:target.actions.find(action=>['reveal','fill','open','choose','search','scroll','inspect'].includes(action))||'defer',
    ref:target.ref,key};
}
async function mount(html){
  await page.evaluate(async html=>{
    const existing=document.querySelector('#test-embedded');
    existing?.remove();
    const frame=document.createElement('iframe');
    frame.id='test-embedded';frame.title='候选人补充资料';frame.width=600;frame.height=400;
    const ready=new Promise(resolve=>{frame.onload=resolve;});
    frame.srcdoc=html;document.querySelector('.question').append(frame);
    await ready;
    window.embedded=frame.contentDocument;
    window.forbidden=0;
    for(const node of window.embedded.querySelectorAll('[data-forbidden]')){
      for(const type of ['input','click','change'])node.addEventListener(type,()=>window.forbidden++);
    }
  },html);
}
const inspect=(ask,signal=AbortSignal.timeout(30000))=>inspectForm({
  browser:engine.exploration,url,controls:[],profile:sample,redact:labelRedactor(sample),
  signal,ask:(_,input,current)=>ask(input,current),eligible:field=>supplementalKeys(field,sample),
});
const agent=(profile,decide,extra={})=>runAgent({engine,url,profile,allowFixture:true,emit:()=>{},
  signal:AbortSignal.timeout(45000),decide:(_,system,input)=>decide(input),...extra});
const clean=async()=>assert.equal(await page.evaluate(()=>window.forbidden+window.campusReport().attempts),0);
try{
  await page.waitFor(()=>window.campusReport?.().groups===29);
  await page.evaluate(()=>{
    document.querySelector('.apply-blocks').remove();
    document.querySelector('[data-target="#skill-panel"]').hidden=true;
  });
  await mount('<label>创作方向<input required><small>按本人资料填写</small></label><label>邮箱<input value="'+testAddress('b')+'" data-forbidden></label>'+
    '<label>订阅营销推送<input type="checkbox" data-forbidden></label><input aria-label="姓名" disabled data-forbidden>'+
    '<button type="button" data-target="#end" data-forbidden>确认投递</button><div id="end" role="group" hidden><textarea></textarea></div>');
  let turns=0;
  const guarded=await inspect(input=>{
    assert.deepEqual(input.targets.map(item=>item.name),['创作方向']);
    assert.ok(!JSON.stringify(input).includes(testAddress('b')) && !Object.values(input.fields).includes('phone'));
    if(++turns===1)return {action:'javascript',code:'document.querySelector("button").click()'};
    if(turns===2)return {action:'fill',ref:input.targets[0].ref,key:'k6'};
    if(turns===3)return {action:'fill',ref:'r9999',key:byName(input,'创作方向')};
    return answer(input);
  });
  assert.equal(guarded.stats.rejected,1);
  assert.equal(guarded.stats.verified,1);
  assert.ok(guarded.reasons.includes('EXISTING_VALUE_REVIEW'));
  assert.equal(await page.evaluate(()=>embedded.querySelector('input').value),sample['label:创作方向']);
  await clean();
  console.log('PASS scope, malicious action, invalid ref/key, premature finish, existing personal value');

  await mount('<label>创作方向<input required><small>按本人资料填写</small></label>');
  const changed=await inspect(async input=>{
    await page.evaluate(()=>{embedded.querySelector('input').value='用户另填的内容';});
    return answer(input);
  });
  assert.equal(changed.stats.verified,0);
  assert.equal(changed.stats.stale,1);
  assert.ok(changed.reasons.includes('EXISTING_VALUE_REVIEW'));
  assert.equal(await page.evaluate(()=>embedded.querySelector('input').value),'用户另填的内容');
  console.log('PASS concurrent edit preserved');

  await mount('<label>创作方向<input required></label>');
  await page.evaluate(()=>{embedded.querySelector('input').oninput=event=>{
    const node=event.target;
    setTimeout(()=>{node.value='';node.setAttribute('aria-invalid','true');},300);
  };});
  const reverted=await inspect(answer);
  assert.equal(reverted.stats.verified,0);
  assert.ok(reverted.reasons.includes('EXPLORATION_REVIEW'));
  assert.deepEqual(reverted.coverage.missing,['创作方向']);
  console.log('PASS asynchronous rejection of an apparently successful write');

  await mount('<label>创作方向<input required data-forbidden><small>按本人资料填写</small></label>');
  const controller=new AbortController();
  await assert.rejects(inspect(input=>{controller.abort(Error('TASK_ENDED'));return answer(input);},controller.signal),/TASK_ENDED/u);
  await assert.rejects(inspect(()=>{throw Error('MODEL_CONNECTION');}),/MODEL_CONNECTION/u);
  assert.equal(await page.evaluate(()=>embedded.querySelector('input').value),'');
  await clean();
  console.log('PASS pause and provider error never dispatch a stale action');

  await mount('<section aria-label="作品补充"><fieldset aria-required="true"><legend>常用工具</legend>'+
    '<label><input type="checkbox" checked>Git</label><label><input type="checkbox">Docker</label>'+
    '<label><input type="checkbox">Rust</label><label><input type="checkbox">Go</label>'+
    '<label><input type="checkbox" data-forbidden>Mercurial</label></fieldset>'+
    '<label>可面试月份<input type="month" required></label>'+
    '<label>自学时长<select required><option value="">请选择</option><option>6</option><option>16</option></select></label>'+
    '<label>作品分享<input type="url" required></label></section>');
  const groups=await inspect(answer);
  if(process.argv.includes('--trace'))console.log(groups);
  assert.deepEqual(groups.reasons,[]);
  assert.deepEqual(groups.coverage,{required:4,filled:4,invalid:0,missing:[]});
  assert.deepEqual(await page.evaluate(()=>[...embedded.querySelectorAll('input,select')].map(node=>
    node.type==='checkbox'?node.checked:node.value)),[true,true,true,true,false,'2027-06','6','https://example.test/portfolio']);
  await clean();
  console.log('PASS partial multi-select, native month, select and URL');

  await mount('<label>创作方向<select required data-forbidden><option value="">请选择</option><option value="a">交互设计</option>'+
    '<option value="b">交互设计</option></select></label>');
  const duplicate=await inspect(input=>{
    assert.ok(!input.targets[0].actions.includes('choose'));
    return {action:'defer',ref:input.targets[0].ref};
  });
  assert.equal(duplicate.stats.verified,0);
  assert.ok(duplicate.reasons.includes('EXPLORATION_REVIEW'));
  await clean();
  console.log('PASS duplicate option rejected');

  await mount('<label>创作方向<input required></label><label>选修专题<input required></label>');
  const decide=input=>{
    if(input.task!=='explore')return {action:'done'};
    const target=input.targets[0];
    const key=Object.keys(input.fields).find(id=>input.fields[id]==='label:'+target.name);
    return key?{action:'fill',ref:target.ref,key}:{action:'defer',ref:target.ref};
  };
  const missing=await agent(sample,decide);
  assert.equal(missing.status,'needs_review');
  assert.deepEqual(missing.coverage,{required:2,filled:1,invalid:0,missing:['选修专题']});
  assert.equal(missing.supplements[0].key,'label:选修专题');
  assert.deepEqual(missing.browserReview,[]);
  assert.deepEqual(missing.reviewItems,[]);
  const resumed=await agent({...sample,'label:选修专题':'信息架构'},decide);
  assert.deepEqual(resumed.coverage,{required:2,filled:2,invalid:0,missing:[]});
  assert.equal(resumed.status,'review');
  assert.equal(await page.evaluate(()=>embedded.querySelectorAll('input')[1].value),'信息架构');
  const readAgain=await agent({...sample,'label:选修专题':'信息架构'},decide);
  assert.equal(readAgain.status,'review');assert.equal(readAgain.written,0);assert.equal(readAgain.verified,2);
  console.log('PASS embedded required issue, supplement and retry');

  await mount('<label>创作方向<input required></label><input type="password" data-forbidden>');
  let logins=0,notices=0;
  const login=await agent(sample,decide,{
    emit:event=>{if(event.status==='login_required')notices++;},
    waitForLogin:async()=>{
      assert.equal(++logins,1);
      await page.evaluate(()=>embedded.querySelector('[type=password]').remove());
      return true;
    },
  });
  assert.equal(notices,1);
  assert.equal(login.status,'review');
  await clean();
  console.log('PASS embedded login paused and confirmed');

  await mount('<iframe sandbox="" title="申请信息表单" srcdoc="<input required>"></iframe>');
  const frame=await inspect(()=>assert.fail('Cross-origin fields should not be offered'));
  assert.ok(frame.reasons.includes('FRAME_REVIEW'));
  await clean();
  console.log('PASS inaccessible form frame flagged');

  await mount('<div role="combobox" tabindex="0" aria-controls="choices" aria-label="创作方向" aria-required="true">请选择</div>');
  await page.evaluate(()=>{
    const doc=window.embedded,trigger=doc.querySelector('[role=combobox]');
    trigger.onclick=()=>{
      const panel=doc.createElement('div');
      panel.id='choices';panel.setAttribute('role','listbox');
      panel.style.cssText='height:60px;overflow:auto';
      panel.innerHTML='<div style="height:220px"><div role="option">工业设计</div></div>';
      panel.onscroll=()=>{
        const option=panel.querySelector('[role=option]');
        option.textContent='交互设计';
        option.onclick=()=>{trigger.textContent=option.textContent;panel.remove();};
      };
      doc.body.append(panel);
    };
  });
  const virtual=await inspect(answer);
  assert.equal(virtual.stats.verified,1);
  assert.ok(virtual.stats.actions.scroll>=1);
  assert.deepEqual(virtual.reasons,[]);
  console.log('PASS late-mounted popup with virtual option');

  // A main-document field with an unhelpful AX name. The ordinary matcher
  // deliberately cannot resolve it. Only inspect reveals the explanatory note.
  await page.evaluate(()=>{
    document.querySelector('#test-embedded').remove();
    const row=document.createElement('div');
    row.innerHTML='<input id="ambiguous" required aria-label="补充项"><small>请写出你的创作方向</small>';
    document.querySelector('.question').append(row);
  });
  const assisted=await agent(sample,input=>{
    if(input.task!=='explore')return {action:'done'};
    const target=input.targets[0];
    if(!target.hints)return {action:'inspect',ref:target.ref};
    assert.ok(target.hints.includes('请写出你的创作方向'));
    return {action:'fill',ref:target.ref,key:byName(input,'创作方向')};
  });
  assert.equal(assisted.status,'review');
  assert.deepEqual(assisted.toolStats.actions,{inspect:1,fill:1});
  assert.deepEqual(assisted.coverage,{required:1,filled:1,invalid:0,missing:[]});
  assert.equal(await page.evaluate(()=>document.querySelector('#ambiguous').value),sample['label:创作方向']);
  console.log('PASS ordinary planner stalled, Pi inspected nearby text and completed a known field');

  await page.evaluate(()=>{
    document.querySelector('#ambiguous').parentElement.remove();
    const row=document.createElement('div');
    row.innerHTML='<button type="button" data-target="#drawing">相关特长</button>'+
      '<section id="drawing" hidden><label>创作方向<input required></label></section>';
    row.querySelector('button').onclick=()=>{row.querySelector('section').hidden=false;};
    document.querySelector('.question').append(row);
  });
  const expanded=await agent(sample,input=>{
    if(input.task!=='explore')return {action:'done'};
    assert.deepEqual(input.targets.map(field=>field.kind),['section']);
    return {action:'reveal',ref:input.targets[0].ref};
  });
  assert.equal(expanded.status,'review');
  assert.deepEqual(expanded.toolStats.actions,{reveal:1});
  assert.deepEqual(expanded.coverage,{required:1,filled:1,invalid:0,missing:[]});
  assert.equal(await page.evaluate(()=>document.querySelector('#drawing input').value),sample['label:创作方向']);
  console.log('PASS revealed ordinary controls returned to the primary agent');

  const choose=(name,opts,value)=>matchingChoices({tag:'SELECT',type:'select-one',name,opts},value);
  const levels=['本科','硕士','博士'];
  assert.deepEqual(choose('学历',levels,'工学硕士'),['硕士']);
  assert.deepEqual(choose('学历层次',levels,'工学学士'),['本科']);
  assert.deepEqual(choose('最高学历',['硕士研究生','大学本科'],'文学学士'),['大学本科']);
  assert.deepEqual(choose('学历级别',levels,'医学博士'),['博士']);
  assert.deepEqual(choose('学历',['硕士','硕士研究生'],'文学硕士'),[]);
  assert.deepEqual(choose('学位',levels,'工学硕士'),['硕士']);
  assert.deepEqual(choose('学历',['工学硕士'],'文学硕士'),[]);
  assert.deepEqual(choose('学历',['工学硕士'],'硕士'),[]);
  for(const name of ['学历','学位','学历 / 学位','学位层次','最高学位','学历（学位）','最高学历','degree']){
    for(const [study,degree] of [['本科','学士'],['研究生','硕士'],['博士研究生','博士']]){
      assert.deepEqual(choose(name,['学士','硕士','博士'],study),[degree]);
      assert.deepEqual(choose(name,['本科','研究生','博士研究生'],degree),[study]);
    }
  }
  assert.deepEqual(choose('学位',levels,'研究生（硕士）'),['硕士']);
  assert.deepEqual(choose('学历',levels,'研究生/博士'),[]);
  assert.deepEqual(choose('学历',levels,'博士研究生'),['博士']);
  assert.deepEqual(choose('学历',['研究生'],'博士研究生'),[]);
  assert.deepEqual(choose('学位证书',levels,'研究生'),[]);
  assert.deepEqual(choose('是否获得学位',levels,'研究生'),[]);
  assert.equal(inputValue({name:'学位',type:'text'},'本科'),'学士');
  assert.equal(inputValue({name:'学历',type:'text'},'硕士'),'研究生');
  const original={'label:最高学位':'硕士',degree:'研究生','label:教育经历[1].学历':'本科',
    'label:教育经历[1].学位':'工学学士','label:教育经历[2].学位':'硕士','label:教育经历[2].学位证书':'另附'};
  const merged=normalizeEducation(original);
  assert.deepEqual(merged,{degree:'研究生','label:教育经历[1].学历':'工学学士','label:教育经历[2].学历':'硕士','label:教育经历[2].学位证书':'另附'});
  assert.deepEqual(normalizeEducation(merged),merged);
  assert.equal(original['label:教育经历[1].学历'],'本科');
  assert.deepEqual(normalizeEducation(Object.fromEntries(Object.entries(original).reverse())),merged);
  const undated=normalizeEducation({'label:教育经历[2].学位':'学士','label:教育经历[1].学校':'示例学院',
    'label:教育经历[2].学历':'本科','label:教育经历[1].学历层次':'研究生'});
  assert.deepEqual(experiencePlan(undated)[0].rows.map(row=>row[0]),['label:教育经历[2].学历','label:教育经历[1].学校']);
  for(const conflict of [{degree:'本科','label:最高学位':'硕士'},
    {'label:教育经历[2].学位':'工学硕士','label:教育经历[2].学历层次':'文学硕士'}]){
    assert.deepEqual(normalizeEducation(conflict,{editable:true}),conflict);
    assert.throws(()=>normalizeEducation(conflict),/学历与学位不一致/u);
  }
  assert.deepEqual(choose('学历',levels,'硕士在读'),[]);
  assert.deepEqual(choose('学历',levels,'非全日制硕士'),[]);
  assert.deepEqual(choose('学历',levels,'博士后'),[]);
  const levelFacts={
    'label:教育经历[1].学校':'示例学院','label:教育经历[1].学历层次':'工学学士','label:教育经历[1].结束时间':'2022-06',
    'label:教育经历[2].学校':'示例学院','label:教育经历[2].学位':'研究生','label:教育经历[2].结束时间':'2025-06',
  };
  const rows=['硕士','本科'].flatMap((selectedText,index)=>{
    const record={position:index+1,scope:'education',rows:2,heading:'教育经历'};
    return [{record,tag:'INPUT',name:'学校名称',value:'示例学院'},{record,tag:'INPUT',name:'学历',popup:true,selectedText}];
  });
  const orderForLevels=()=>existingExperienceOrder(rows,experiencePlan(levelFacts),levelFacts).get('education');
  assert.deepEqual(orderForLevels().order,[0,1]);
  rows[1].selectedText='本科';
  assert.equal(orderForLevels().needsOrder,true);
  const checkPicker=async (labels,name='学历',value='工学硕士')=>{
    let chosen='';
    const panel={items:labels.map(text=>({text,role:'option'})),tags:[],value:''};
    const result=await drivePicker({engine:{
      readPicker:async()=>chosen?{value:chosen}:panel,
      actPicker:async(_owner,_url,_before,next)=>{chosen=labels[next.index];},
    },owner:{name,popup:true},url,value,signal:AbortSignal.timeout(6000),progress:()=>{}});
    return [result,chosen];
  };
  assert.deepEqual(await checkPicker(levels),[{ok:true},'硕士']);
  assert.deepEqual(await checkPicker(['硕士','硕士研究生']),[{ok:false,issue:'OPTION_AMBIGUOUS'},'']);
  assert.deepEqual(await checkPicker(['学士','硕士'],'学位','本科'),[{ok:true},'学士']);
  // At 82px per scroll, row 5 (160..192) would be clipped first at
  // the bottom of the 103px viewport, then at its top. Never click a
  // neighbour, a partly visible row or a stale node on the next screen.
  await page.evaluate(()=>{
    document.body.innerHTML='<label>专业类别<input readonly required role="combobox" aria-controls="majors" aria-expanded="true"></label>'+
      '<div role="listbox" id="majors" style="height:103px;overflow:auto;padding:0"><div style="height:512px"></div></div>';
    const panel=document.getElementById('majors'),input=document.querySelector('input');
    window.pickerClicks=[];
    const draw=()=>{
      const start=Math.max(0,Math.floor(panel.scrollTop/32)-1);
      const rows=panel.firstElementChild;
      rows.style.cssText='box-sizing:border-box;height:512px;padding-top:'+start*32+'px';
      rows.replaceChildren();
      for(let i=start;i<Math.min(16,start+6);i++){
        const row=document.createElement('div');
        row.setAttribute('role','option');
        row.style.cssText='box-sizing:border-box;height:32px;margin:0';
        row.textContent=i===5?'应用数学':'类别 '+i;
        row.onclick=()=>{
          const rect=row.getBoundingClientRect(),bounds=panel.getBoundingClientRect();
          window.pickerClicks.push([i,rect.top>=bounds.top && rect.bottom<=bounds.bottom]);
          input.value=row.textContent;panel.hidden=true;input.setAttribute('aria-expanded','false');
        };
        rows.append(row);
      }
    };
    panel.onscroll=draw;draw();
  });
  const majorOwner=(await engine.snapshot()).controls.find(control=>control.name==='专业类别');
  let hiddenRow=false;
  const redraw={...engine,actPicker:async(owner,url,before,next)=>{
    if(next.kind==='option' && !hiddenRow){
      hiddenRow=await page.evaluate(()=>{
        const panel=document.getElementById('majors'),first=panel.querySelector('[role=option]');
        if(first.getBoundingClientRect().bottom>panel.getBoundingClientRect().top)return false;
        first.style.visibility='hidden';
        return true;
      });
    }
    return engine.actPicker(owner,url,before,next);
  }};
  const majorResult=await drivePicker({engine:redraw,owner:majorOwner,url,value:'应用数学',signal:AbortSignal.timeout(12000),progress:()=>{}});
  assert.ok(hiddenRow);
  assert.deepEqual(majorResult,{ok:true});
  assert.deepEqual(await page.evaluate(()=>window.pickerClicks),[[5,true]]);
  console.log('PASS clipped dropdown row and virtual redraw immediately before dispatch');
  await page.evaluate(()=>{
    document.body.innerHTML='<div><span>预计获取双证时间</span>'+
      '<select required aria-label="年"><option value="">请选择</option><option>2028</option></select>'+
      '<select required aria-label="月"><option value="">请选择</option><option>07</option><option>09</option></select></div>';
  });
  const unrelatedDate={major:'数学','label:毕业时间':'2028-07'};
  const missingDate=await agent(unrelatedDate,input=>{
    assert.notEqual(input.task,'explore');
    return {action:'done'};
  });
  assert.deepEqual(missingDate.supplements,[{key:'label:预计获取双证时间',label:'预计获取双证时间（年月）',type:'month'}]);
  assert.deepEqual(missingDate.browserReview,[]);
  assert.equal(missingDate.written,0);
  const answeredDate=await agent({...unrelatedDate,'label:预计获取双证时间':'2028-09'},()=>({action:'done'}));
  assert.equal(answeredDate.written,2);
  assert.deepEqual(answeredDate.reasons,[]);
  assert.deepEqual(await page.evaluate(()=>Array.from(document.querySelectorAll('select'),node=>node.value)),['2028','09']);
  console.log('PASS single year/month supplement, no second-pass remapping or duplicate review');
  await page.evaluate(()=>{
    document.body.innerHTML='<section><h2>教育经历</h2><fieldset><legend>第 1 条</legend><label>学校名称<input required></label>'+
      '<div><span>入学时间</span><input placeholder="YYYY" required><span>/</span><input placeholder="MM" required></div>'+
      '<div><span>毕业时间</span><select required><option value="">请选择年份</option><option>2026</option></select>'+
      '<select required><option value="">请选择月份</option><option>06月</option><option>09月</option></select></div></fieldset></section>';
  });
  const studyDates={'label:教育经历[1].学校名称':'示例学院','label:教育经历[1].起止时间':'2022-09 至 2026-06'};
  for(const writes of [5,0]){
    const filledDates=await agent(studyDates,()=>({action:'done'}));
    assert.equal(filledDates.written,writes,JSON.stringify(filledDates));
    assert.equal(filledDates.coverage.filled,5);
    assert.deepEqual(await page.evaluate(()=>Array.from(document.querySelectorAll('input,select'),el=>el.value)),
      ['示例学院','2022','09','2026','06月']);
  }
  console.log('PASS masked and unnamed year/month pairs in one education record, stable on recheck');
  await page.evaluate(()=>{
    document.body.innerHTML='<label>最高学历<select required><option value=""></option><option>本科</option><option>研究生</option></select></label>'+
      '<label>最高学位<select required><option value=""></option><option>学士</option><option>硕士</option></select></label>';
  });
  for(const [profile,writes] of [[{'label:最高学位':'硕士'},2],[{degree:'研究生'},0]]){
    const result=await agent(profile,async()=>({action:'done'}));
    assert.deepEqual(result.coverage,{required:2,filled:2,invalid:0,missing:[]});
    assert.equal(result.written,writes);
    assert.equal(result.verified,2);
    assert.deepEqual(await page.evaluate(()=>Array.from(document.querySelectorAll('select'),node=>node.value)),['研究生','硕士']);
  }
  await page.evaluate(()=>{
    document.body.innerHTML='<label>学历<input required></label><label>学位<input required></label>';
  });
  const textPair=await agent({'label:学位':'学士'},async()=>({action:'done'}));
  assert.equal(textPair.written,2);
  assert.deepEqual(await page.evaluate(()=>Array.from(document.querySelectorAll('input'),node=>node.value)),['本科','学士']);
  await page.evaluate(()=>{
    document.body.innerHTML='<fieldset><legend>学历</legend><label><input required type="radio" name="study">本科</label>'+
      '<label><input type="radio" name="study">研究生</label></fieldset>'+
      '<fieldset><legend>学位</legend><label><input required type="radio" name="degree">学士</label>'+
      '<label><input type="radio" name="degree">硕士</label></fieldset>';
  });
  const radioPair=await agent({degree:'研究生'},async()=>({action:'done'}));
  assert.equal(radioPair.written,2);
  assert.deepEqual(await page.evaluate(()=>Array.from(document.querySelectorAll('input'),node=>node.checked)),[false,true,false,true]);
  console.log('PASS shared education data, separate fields, bidirectional level choices and same-school rows');
  await page.evaluate(()=>{
    const study='<article><label>院校名称<input required></label><label>专业<input required></label>'+
      '<label>学位<input required></label><label>毕业时间<input required placeholder="YYYY.MM"></label></article>';
    const job='<li><label>公司名称<input required></label><label>职位名称<input required></label></li>';
    document.body.innerHTML='<section><h2>教育经历</h2>'+study+study+'</section>'+
      '<section><h2>实习经历</h2><ul>'+job+job+'</ul></section>';
  });
  const cards={
    'label:教育经历[1].学校名称':'同一示例学院','label:教育经历[1].专业':'同一专业','label:教育经历[1].学历':'本科',
    'label:教育经历[1].起止时间':'2018.09 -- 2022.06',
    'label:教育经历[2].学校名称':'同一示例学院','label:教育经历[2].专业':'同一专业','label:教育经历[2].学历':'研究生',
    'label:教育经历[2].起止时间':'2022.09 -- 2025.06',
    'label:实习经历[1].公司名称':'示例单位甲','label:实习经历[1].职位名称':'甲岗位','label:实习经历[1].结束时间':'2023.09',
    'label:实习经历[2].公司名称':'示例单位乙','label:实习经历[2].职位名称':'乙岗位','label:实习经历[2].结束时间':'2024.09',
  };
  const cardResult=await agent(cards,async()=>({action:'done'}));
  assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('input')].map(input=>input.value)),
    ['同一示例学院','同一专业','硕士','2025.06','同一示例学院','同一专业','学士','2022.06',
      '示例单位乙','乙岗位','示例单位甲','甲岗位'],JSON.stringify(cardResult));
  assert.equal(cardResult.coverage.filled,12);
  assert.equal(cardResult.status,'review');
  const keptCards=await agent(cards,async()=>({action:'done'}));
  assert.equal(keptCards.written,0);
  assert.equal(keptCards.verified,12);
  console.log('PASS plain repeated cards, identical school and major, masked dates, second run without rewrites');
  const ranks=['1%-10%','10%-30%','30%-50%','50%-100%'];
  assert.deepEqual(choose('成绩分位',ranks,'12 / 48'),[ranks[1]]);
  assert.deepEqual(choose('成绩分位',ranks,'30%'),[]);
  assert.deepEqual(choose('成绩分位',ranks,'0/0'),[]);
  assert.deepEqual(choose('成绩分位',ranks,'8.5%'),[ranks[0]]);
  assert.deepEqual(await checkPicker(ranks,'成绩分位','4 / 10'),[{ok:true},ranks[2]]);
  assert.deepEqual(await checkPicker(ranks,'成绩分位','30%'),[{ok:false,issue:'OPTION_AMBIGUOUS'},'']);
  await page.evaluate(options=>{
    document.body.innerHTML='<div class="apply-field"><div class="title">成绩分位</div><div class="ui-Dropdown-container">'+
      '<label class="ui-Select-container"><span class="ui-Input-display-value"></span><input type="text" placeholder="请选择"></label>'+
      '<span><div class="ui-Dropdown-dropdown panel"><div class="ui-Select-scrollable"></div></div></span></div></div>';
    const list=document.querySelector('.ui-Select-scrollable');
    for(const text of options){
      const option=document.createElement('div');
      option.className='ui-Select-common-item';
      option.innerHTML='<div class="ui-Menu-container"><div class="ui-Menu-content-item"><div class="option-label-example"></div></div></div>';
      option.querySelector('.option-label-example').textContent=text;
      list.append(option);
    }
  },ranks);
  const rankOwner=(await engine.snapshot()).controls.find(item=>item.name==='成绩分位' && item.popup);
  assert.ok(rankOwner);
  const rankPanel=await engine.readPicker(rankOwner);
  assert.deepEqual(rankPanel.items.map(item=>item.text),ranks);
  assert.equal((await engine.readPicker({...rankOwner,name:'其他'})).items,undefined);
  await page.evaluate(()=>document.querySelector('.ui-Select-common-item').classList.add('ui-Menu-disabled'));
  assert.equal((await engine.readPicker(rankOwner)).items[0].disabled,true);
  await assert.rejects(engine.actPicker(rankOwner,url,JSON.stringify(rankPanel),{index:0,kind:'option'}),/STALE_CONTROL/u);
  await page.evaluate(()=>document.querySelector('.ui-Dropdown-container').append(document.querySelector('.panel').cloneNode(true)));
  assert.equal((await engine.readPicker(rankOwner)).items,undefined);
  assert.deepEqual(choose('是否接受岗位调剂',['是','否'],'不接受'),['否']);
  assert.deepEqual(choose('是否接受协议',['是','否'],'接受'),[]);
  console.log('PASS ranked intervals, ambiguous boundary, reassignment and unrelated consent');

  // This list recycles its rows. Matching the first visible interval is
  // unsafe when the other inclusive boundary is still below the viewport.
  for(const [value,expected] of [['10%',''],['47%','40%-50%'],['4%','1%-10%']]){
    await page.evaluate(()=>{
      document.body.innerHTML='<label>成绩分位<input required readonly role="combobox" aria-controls="rank-options" aria-expanded="false"></label>'+
        '<div id="rank-options" hidden role="listbox" style="height:90px;overflow:auto;width:210px"><div style="height:324px;position:relative"></div></div>'+
        '<label>专业<input required></label>';
      const owner=document.querySelector('input'),menu=document.querySelector('[role=listbox]');
      window.picks=0;window.scrolls=0;
      const paint=()=>{
        const start=Math.floor(menu.scrollTop/36);
        menu.firstChild.replaceChildren();
        for(let i=start;i<Math.min(9,start+4);i++){
          const option=document.createElement('div');
          option.setAttribute('role','option');option.setAttribute('aria-posinset',String(i+1));
          option.textContent=(i===0?1:i*10)+'%-'+(i+1)*10+'%';
          option.style.cssText='position:absolute;height:36px;left:0;width:190px;top:'+i*36+'px;cursor:pointer';
          option.onmousedown=e=>e.preventDefault();
          option.onclick=()=>{window.picks++;owner.value=option.textContent;owner.blur();};
          menu.firstChild.append(option);
        }
      };
      owner.onclick=()=>{menu.hidden=false;owner.setAttribute('aria-expanded','true');paint();};
      owner.onblur=()=>{menu.hidden=true;owner.setAttribute('aria-expanded','false');};
      menu.onscroll=()=>{window.scrolls++;paint();};
    });
    const handled=await agent({'label:成绩分位':value,major:'测试专业'},async()=>({action:'done'}));
    const actual=await page.evaluate(()=>({values:[...document.querySelectorAll('input')].map(input=>input.value),
      picks:window.picks,scrolls:window.scrolls,closed:document.querySelector('[role=listbox]').hidden}));
    assert.deepEqual(actual.values,[expected,'测试专业'],JSON.stringify({actual,handled}));
    assert.equal(actual.picks,Number(Boolean(expected)));
    assert.ok(actual.closed);
    if(expected)assert.ok(actual.scrolls>=3);
    assert.equal(handled.reasons.includes('OPTION_AMBIGUOUS'),!expected);
  }
  console.log('PASS recycled options, ambiguous menu dismissal and independent fields');

  const existing={...engine,sharedTab:true};
  await page.evaluate(()=>{
    document.body.innerHTML='<label>学位<input required value="学士"></label>';
  });
  let requested=0;
  const occupied=await agent({degree:'研究生'},async input=>{
    if(!input.task && !requested++)return {action:'fill',ref:input.controls[0].ref,key:'degree'};
    return {action:'done'};
  },{engine:{...existing,act:()=>assert.fail('An observed value must not be sent to the writer')}});
  assert.ok(requested>0);
  assert.equal(occupied.written,0);
  assert.ok(occupied.reasons.includes('EXISTING_VALUE_REVIEW'));
  assert.equal(await page.evaluate(()=>document.querySelector('input').value),'学士');
  const profileName='示例甲';
  const masked=target=>prefillComparison({name:'姓名',value:target},profileName);
  assert.ok(masked('示 例甲'));
  assert.equal(masked('示例乙'),undefined);
  assert.equal(masked('*示例甲'),undefined);
  const mobile='13'+'0'.repeat(9);
  assert.ok(prefillComparison({name:'手机号码',dialCode:'+86',value:mobile.slice(0,3)+'.'+mobile.slice(3)},mobile));
  assert.equal(prefillComparison({name:'手机号码',dialCode:'+1',value:mobile},mobile),undefined);
  for(const verdict of ['keep','review','changed','malformed']){
    await page.evaluate(()=>{document.body.innerHTML='<label>姓名<input required value="示 例甲"></label>';});
    let comparisons=0;
    const result=agent({name:profileName},async input=>{
      if(input.task!=='prefill')return {action:'done'};
      comparisons++;
      assert.equal(input.field,'name');
      assert.ok(!JSON.stringify(input).includes('示'));
      if(verdict==='changed')await page.evaluate(()=>{document.querySelector('input').value='另一人';});
      if(verdict==='malformed')return {action:'keep',write:true};
      return {action:verdict==='review'?'review':'keep'};
    },{engine:existing});
    if(verdict==='keep'){
      const same=await result;
      assert.equal(same.verified,1);assert.equal(same.written,0);
    }else await assert.rejects(result,/SENSITIVE_VALUE_CONFLICT/u);
    assert.equal(comparisons,1);
    assert.equal(await page.evaluate(()=>document.querySelector('input').value),verdict==='changed'?'另一人':'示 例甲');
  }
  console.log('PASS masked prefill review, stale model decision and no overwrite');

  // A localized calendar may reuse the same CSS class for months and years,
  // including two disabled boundary years on the previous/next page.
  const renderCalendar=monthOnly=>page.evaluate(onlyMonth=>{
    document.body.innerHTML='<div class="dropdown"><label>出生日期 (年龄)<input placeholder="请选择日期" required readonly><span class="picker-addon"></span></label><div class="dropdown-list"><div class="selector-content"></div><div class="grid"></div></div></div>';
    const panel=document.querySelector('.dropdown-list'),title=document.querySelector('.selector-content'),grid=document.querySelector('.grid');
    const owner=document.querySelector('input');
    function item(parent,name,caption,click){
      const el=document.createElement('span');
      el.className=name;el.innerText=caption;el.onclick=click;
      el.style.cssText='display:inline-block;padding:6px;cursor:pointer';
      parent.append(el);return el;
    }
    function years(first){
      title.replaceChildren();grid.replaceChildren();
      item(title,'icondoubleLeft','',()=>years(first-10));
      item(title,'selector-year',first+' - '+(first+9));
      item(title,'icondoubleRight','',()=>years(first+10));
      for(let y=first-1;y<=first+10;y++){
        const wrapper=document.createElement('span');
        const blocked=y<first || y>first+9;
        wrapper.className='year-wrapper'+(blocked?' UI-disabled-border':'');
        grid.append(wrapper);
        item(wrapper,'year-item',String(y),()=>blocked?window.forbidden++:months(y));
      }
    }
    function months(year){
      title.replaceChildren();grid.replaceChildren();
      item(title,'selector-year',year+'年',()=>years(Math.floor(year/10)*10));
      '一 二 三 四 五 六 七 八 九 十 十一 十二'.split(' ').forEach((name,i)=>{
        item(grid,'year-item',name+'月',()=>days(year,i+1));
      });
    }
    function days(year,month){
      if(onlyMonth){
        owner.value=year+'-'+month+' （20岁）';owner.removeAttribute('placeholder');panel.remove();return;
      }
      title.replaceChildren();grid.replaceChildren();
      item(title,'selector-year',year+'年',()=>years(Math.floor(year/10)*10));
      item(title,'selector-month',month+'月',()=>months(year));
      for(let day=1;day<=30;day++)item(grid,'date-item',String(day),()=>{
        owner.value=[year,month,day].join('-');panel.remove();
      });
    }
    window.forbidden=0;
    months(2026);
  },monthOnly);
  await renderCalendar(false);
  const dob=(await engine.snapshot()).controls.find(c=>c.tag==='INPUT' && c.readOnly);
  assert.ok(dob);
  const dateResult=await drivePicker({engine,owner:dob,url,value:'2019-11-22',signal:AbortSignal.timeout(20000),progress:()=>{}});
  assert.equal(dateResult?.ok,true);
  assert.deepEqual(await page.evaluate(()=>[document.querySelector('input').value,window.forbidden]),['2019-11-22',0]);
  console.log('PASS Chinese month picker, disabled decade edges and day selection');

  await renderCalendar(true);
  const monthOwner=(await engine.snapshot()).controls.find(c=>c.tag==='INPUT' && c.readOnly);
  const monthResult=await drivePicker({engine,owner:monthOwner,url,value:'2006-03-25',signal:AbortSignal.timeout(20000),progress:()=>{}});
  assert.equal(monthResult?.ok,true);
  const displayed=(await engine.snapshot()).controls.find(c=>c.tag==='INPUT' && c.readOnly);
  assert.ok(displayed?.popup && displayed.required);
  const birth='2006-03-25';
  assert.ok(sameBirthMonth(displayed,displayed.value,birth));
  assert.ok(!sameBirthMonth(displayed,'2006-03-12 (20岁)',birth));
  assert.ok(!sameBirthMonth(displayed,'2006-04 (20岁)',birth));
  assert.ok(!sameBirthMonth({...displayed,readOnly:false},displayed.value,birth));
  assert.ok(!sameBirthMonth({name:'毕业日期',readOnly:true,popup:true},displayed.value,birth));
  const savedBirth=await agent({'label:出生日期':birth},async()=>({action:'done'}),{engine:existing});
  assert.equal(savedBirth.verified,1);assert.equal(savedBirth.written,0);
  assert.equal(savedBirth.coverage.filled,1);
  await assert.rejects(agent({'label:出生日期':'2006-04-25'},async()=>({action:'done'}),{engine:existing}),/SENSITIVE_VALUE_CONFLICT/u);
  console.log('PASS month-only birth picker, saved age display and different month conflict');

  await page.evaluate(()=>{
    document.body.innerHTML='<label>期望薪资<input required></label>';
    const input=document.querySelector('input');
    input.addEventListener('focus',()=>{input.dataset.focused='yes';});
    input.addEventListener('blur',()=>{if(input.value)input.dataset.validated='yes';});
  });
  const salary=(await engine.snapshot()).controls.find(c=>c.tag==='INPUT');
  await engine.act(salary,'fill','面议',url);
  assert.deepEqual(await page.evaluate(()=>({...document.querySelector('input').dataset})),{focused:'yes',validated:'yes'});
  await page.evaluate(()=>{
    const input=document.querySelector('input');input.value='';
    input.addEventListener('focus',()=>{input.value='已有内容';});
  });
  const refreshed=(await engine.snapshot()).controls.find(c=>c.tag==='INPUT');
  await assert.rejects(engine.act(refreshed,'fill','面议',url),/STALE_CONTROL/u);
  assert.equal(await page.evaluate(()=>document.querySelector('input').value),'已有内容');
  console.log('PASS input blur validation and prefill arriving on focus');

  const fixture=await sampleProfile();
  try{
    await page.evaluate(()=>{
      document.body.innerHTML='<label>姓名<input></label><label>邮箱<input></label>'+
        '<div class="field"><div class="title"><span>上传简历</span></div>'+
        '<div class="file_upload"><button type="button" class="file_upload-btn"><span>previous.pdf</span></button>'+
        '<input hidden type="file"></div><div>上传附加简历后，会自动解析、填充申请表信息。</div></div>';
      const input=document.querySelector('[type=file]');
      input.onchange=()=>{document.querySelector("button span").innerText=input.files[0].name;};
    });
    const fileControl=async()=>(await engine.snapshot()).controls.find(c=>c.attachment==='resume');
    const resume=await fileControl();
    assert.ok(resume?.autoParse);
    const receipt=await engine.act(resume,'upload',fixture.resume,url);
    assert.equal(await engine.verifyUpload(resume,fixture.resume,receipt),false);
    assert.equal(receipt.cardVerified,true);
    assert.ok(receipt.proof && !receipt.proof.confirmed);
    const selected=await fileControl();
    assert.ok(await engine.sameUpload(selected,fixture.resume,receipt.proof));
    assert.equal(await engine.sameUpload(selected,fixture.resume,{...receipt.proof,targetId:'other'}),false);
    assert.equal(await engine.sameUpload(selected,fixture.resume,{...receipt.proof,modified:0}),false);
    await page.evaluate(()=>{document.querySelector('.field').insertAdjacentHTML('beforeend','<div>上传成功</div>');});
    assert.equal(await engine.verifyUpload(resume,fixture.resume,receipt),true);
    assert.ok(receipt.proof.confirmed);
    await page.evaluate(()=>{document.querySelector('[type=file]').value='';});
    assert.equal(await engine.sameUpload(selected,fixture.resume,receipt.proof),false);
    const retryCard=async proof=>{
      const result=await agent({resume:fixture.resume},()=>({action:'done'}),{
        uploadProofs:new Map([['resume',{...proof,url}]]),
        engine:{...engine,act:()=>assert.fail('must not re-upload a card after losing selection evidence')},
      });
      assert.equal(result.written,0);
      assert.equal(result.verified,0);
      assert.ok(result.reasons.includes('ATTACHMENT_REVIEW'));
      assert.ok(result.browserReview.some(item=>item.includes('简历')));
    };
    await retryCard(receipt.proof);
    assert.equal(await engine.verifyUpload(resume,fixture.resume,receipt),true);
    assert.equal(receipt.proof.selectedAt,null);
    await page.evaluate(()=>{const el=document.querySelector('[type=file]');el.replaceWith(el.cloneNode());});
    await retryCard(receipt.proof);
    await page.evaluate(()=>{document.querySelector('.field').insertAdjacentHTML('beforeend','<div>全局简历库</div>');});
    assert.equal(await fileControl(),undefined);
    console.log('PASS single application file button, acknowledgement and global library exclusion');
    await checkContactForm({page,engine,agent,fixture});
  }finally{await discardSample(fixture);}
}finally{
  await engine.close();
  await host.close();
}
