import assert from 'node:assert/strict';
import { mkdtemp,writeFile,mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openChrome } from '../chrome.mjs';
import { makeEngine } from '../engine.mjs';
import { runAgent } from '../agent.mjs';
import { testDecision,liveDecision,revealAdditionalQuestions,varyOptions,questionResults,extraFacts,extraExpected } from './campus-model.mjs';
import { resolveAlias } from '../choices.mjs';
import { experiencePlan,experienceRow,experienceDateKeys } from '../experiences.mjs';
import { practiceURL,sampleProfile,practiceScore,discardSample } from '../practice/sample.mjs';

const flags=process.argv.slice(2);
const root=await mkdtemp(path.join(tmpdir(),'CareerDesk-campus-'));
const gaps=flags.includes('--gaps'),trace=flags.includes('--trace');
const nested=flags.includes('--nested');
const variant=flags.includes('--variant');
const partial=flags.includes('--partial');
const reviewFields=flags.includes('--review-fields');
if(reviewFields && (variant || gaps || flags.includes('--live-gpt')))throw Error('Use --review-fields with ordinary offline samples.');
if(partial && (!variant || gaps))throw Error('Use --partial with --variant and complete sample profiles.');
const intervene=flags.includes('--intervene');
if(intervene && (!flags.includes('--stale') || flags.includes('--single') || gaps || partial))
  throw Error('Use --intervene with --stale and two complete sample profiles.');
const extraRequired=variant?4:0;
const categories=experiencePlan({'label:语言能力[1].语言':'英语','label:作品信息[1].名称':'示例作品',
  'label:游戏经历[1].游戏名称':'合成游戏','label:竞赛获奖[1].获奖时间':'2025-11','label:竞赛获奖[2].获奖时间':'2026-05'});
for(const name of ['语言能力','作品信息','游戏经历'])assert.equal(experienceRow(name+' 1',categories).keys.length,1);
assert.deepEqual(experienceDateKeys(experienceRow('获奖经历 1',categories),{side:'single',unit:'month',label:'获奖年月'},
  {'label:竞赛获奖[2].获奖时间':'2026-05'}),['label:竞赛获奖[2].获奖时间']);
const awards={'label:竞赛获奖[1].时间':'2025年11月','label:竞赛获奖[2].时间':'2026年5月'};
assert.deepEqual(experienceDateKeys(experienceRow('获奖经历 1',experiencePlan(awards)),
  {side:'single',unit:'month',label:'获奖时间'},awards),['label:竞赛获奖[2].时间']);
assert.equal(resolveAlias(['A','B'],{aliases:{A:['同义词'],B:['同义词']}},'同义词'),undefined);
assert.equal(resolveAlias(['A','B'],{aliases:{A:['同义词']}},'同义词'),undefined);
assert.equal(resolveAlias(['A2','B3'],{aliases:{A2:['项目5'],B3:[]}},'项目5'),undefined);
assert.equal(resolveAlias(['A','B'],{aliases:{B:[],A:['同义词']}},'同义词'),'A');
assert.equal(resolveAlias(['E4','E6'],{aliases:{E4:['专业六级考试'],E6:[]}},'专业六级','证书'),undefined);
assert.equal(resolveAlias(['E4','E6'],{aliases:{E4:[],E6:['专业六级考试']}},'专业六级','证书'),'E6');
const samples=flags.includes('--single')?[false]:[false,true];
const evidence=flags.find(arg=>arg.startsWith('--output='))?.slice(9);
if(evidence)await mkdir(evidence,{recursive:true});

async function run(host,second,liveDecision){
  const name=second?'sample-b':'sample-a',url=practiceURL();
  const manualChoice=intervene?(second?'CET-4':'CET-6'):'';
  const manualConflict=intervene && second;
  const skillGap=variant && gaps && second;
  const page=await host.tab(url);
  await page.cdp('Emulation.setDeviceMetricsOverride',{width:second?980:1440,height:900,deviceScaleFactor:1,mobile:false});
  await page.waitFor(()=>window.campusReport && window.campusReport().groups===29);
  const rapid=flags.includes('--rapid-switch');
  if(flags.includes('--blur') || rapid)await page.evaluate(rapid=>{
    window.lostQueries=0;
    function dropFirstSearch(event){
      const field=event.target;
      if(field.placeholder!=='请输入就读学校' || !field.value)return;
      if(++window.lostQueries===(rapid?2:1))document.removeEventListener('input',dropFirstSearch);
      field.blur();
      window.lostOneQuery=true;
    }
    document.addEventListener('input',dropFirstSearch);
    function loseFirstOpening(event){
      const field=event.target;
      if(!field.matches('.month-range input') || field.placeholder!=='年')return;
      document.removeEventListener('click',loseFirstOpening,true);
      event.stopImmediatePropagation();
      field.blur();
      window.lostOneOpening=true;
    }
    document.addEventListener('click',loseFirstOpening,true);
    function loseFirstYear(event){
      const list=event.target.closest('.month-range .ui-Dropdown-dropdown');
      if(!list || !/^\d{4}$/u.test(event.target.innerText?.trim()))return;
      document.removeEventListener('click',loseFirstYear,true);
      event.stopImmediatePropagation();
      list.closest('.ui-Dropdown-container').querySelector('input').dispatchEvent(new Event('blur'));
      window.lostOneYear=true;
    }
    document.addEventListener('click',loseFirstYear,true);
  },rapid);
  // Keep the same offline application and independent scoring. Perturb its
  // public DOM, including rows created later, without changing any answers.
  if(nested)await page.evaluate(()=>{
    const alternate=new Map([['姓名','候选人姓名'],['邮箱','联系邮箱'],['手机号码','联系电话'],
      ['最高学历','学历层次'],['学校名称','就读院校'],['专业名称','所学专业'],
      ['就读时间','在校时间'],['获奖时间','获奖年月'],['意向工作城市','期望工作城市']]);
    function vary(field){
      const caption=field.querySelector('.title');
      if(!caption)return;
      const text=caption.querySelector('span span');
      if(text && alternate.has(text.textContent))text.textContent=alternate.get(text.textContent);
      const marker=caption.querySelector('.required-asterisk');
      if(marker){
        const shell=document.createElement('span');
        marker.replaceWith(shell);shell.append(marker);
      }
      const control=field.querySelector('.ctrl');
      for(let i=0;i<5;i++){
        const wrap=document.createElement('div');
        control.replaceWith(wrap);wrap.append(control);
      }
    }
    document.querySelectorAll('.apply-field').forEach(vary);
    const personal=document.querySelectorAll('.apply-block')[2].querySelector('.apply-fields');
    personal.prepend(personal.children[4]);
    for(const region of document.querySelectorAll('.apply-block')){
      new MutationObserver(records=>{
        for(const record of records)for(const added of record.addedNodes){
          if(added.nodeType===1)added.querySelectorAll('.apply-field').forEach(vary);
        }
      }).observe(region,{childList:true});
    }
  });
  const engine=await makeEngine(host,page);
  const capture=async stage=>{
    if(!evidence || (await page.info()).url!==url)return;
    const {data}=await page.cdp('Page.captureScreenshot',{format:'png',captureBeyondViewport:true});
    await writeFile(path.join(evidence,name+'-'+stage+'.png'),Buffer.from(data,'base64'));
  };
  let profile,completeProfile;
  try{
    const before=await engine.snapshot();
    const counts=await page.evaluate(()=>window.campusReport());
    const structure=await page.evaluate(()=>({
      sections:document.querySelectorAll('.apply-block').length,
      stars:document.querySelectorAll('.required-asterisk').length,
      files:document.querySelectorAll('input[type=file][hidden]').length,
      nativeRequired:document.querySelectorAll('[required]').length,
      login:document.querySelectorAll('input[type=password],input[autocomplete=one-time-code]').length,
      depth:[...document.querySelectorAll('input')].reduce((depth,element)=>{
        let n=0;for(let item=element;item && !item.matches('.apply-field');item=item.parentElement)n++;
        return Math.max(n,depth);
      },0),
    }));
    assert.equal(structure.sections,7);assert.equal(structure.files,2);
    assert.equal(structure.nativeRequired,0);assert.equal(structure.login,0);
    assert.ok(structure.depth>=(nested?13:8));
    assert.equal(structure.stars,counts.required);
    assert.equal(counts.required,21);
    assert.equal(counts.requiredControls,26);
    assert.equal(before.controls.filter(field=>field.required).length,26,
      JSON.stringify(before.controls.filter(field=>!field.required).map(field=>[field.name,field.heading])));
    assert.equal(before.login,false);
    console.log(name,{structure,groups:counts.groups,questions:counts.required,requiredControls:counts.requiredControls,
      seen:before.controls.filter(field=>field.required).length,login:before.login});
    if(flags.includes('--inspect') || trace)console.log(before.controls.map(field=>[field.name,field.role,field.required?'*':'',field.heading,field.attachment].filter(Boolean).join(' ')).join('\n'));
    await capture('empty');
    if(flags.includes('--inspect'))return;
    profile=await sampleProfile(second,{gaps});
    if(variant){
      Object.assign(profile,extraFacts);
      if(skillGap)delete profile['label:熟练掌握的工具'];
      await page.evaluate(revealAdditionalQuestions);
      if(!liveDecision && !second){
        // Exercise an unresolved optional section from the real observation
        // without changing a single field. Required counts alone cannot catch it.
        const snapshot=await engine.snapshot();
        const awards=snapshot.controls.filter(item=>item.record?.heading==='Honors and distinctions');
        let requests=0;
        const refused=await runAgent({url,profile,allowFixture:true,signal:AbortSignal.timeout(15000),emit:()=>{},
          engine:{snapshot:async()=>({...snapshot,controls:structuredClone(awards),viewport:undefined}),
            act:async()=>assert.fail('An unrecognized section must not be edited')},
          decide:async(_model,_instruction,input)=>{
            if(input.task==='section'){requests++;return {action:'review'};}
            return {action:'done'};
          }});
        assert.equal(requests,2);
        assert.equal(refused.status,'needs_review');
        assert.ok(refused.reasons.includes('UNMAPPED_SECTION'));
        assert.ok(refused.browserReview.includes('Honors and distinctions'));
      }
      if(partial)await page.evaluate(conflict=>{
        document.querySelector('#more-questions input[value='+(conflict?'Excel':'Git')+']').checked=true;
        document.querySelector('#languages').options[conflict?1:0].selected=true;
      },second);
    }
    const started=performance.now();
    let staleOption,lostSearchOption;
    const probe={...engine,async act(target,action,value,...args){
      if(trace)console.log(name,action,target.name,target.record?.position||'');
      if(rapid && !lostSearchOption && action==='choose' && target.role==='option' &&
        target.name===profile['label:教育经历[2].学校名称']){
        lostSearchOption=target.id;
        assert.ok(await page.evaluate(()=>{
          const input=document.querySelector('input[placeholder="请输入就读学校"]');
          const list=input?.closest('.ui-Dropdown-container')?.querySelector('.ui-Dropdown-dropdown');
          if(!list)return false;
          input.dispatchEvent(new Event('blur'));
          return !list.isConnected && !input.value;
        }));
      }else if(lostSearchOption && action==='choose')assert.notEqual(target.id,lostSearchOption);
      if(flags.includes('--stale') && !staleOption && action==='choose' && target.role==='option' &&
        target.dateSegment?.side==='start' && target.dateSegment.unit==='year'){
        // Lose the menu between its observation and the engine's live identity
        // check. A click handler alone cannot simulate this timing.
        assert.equal(await page.evaluate(()=>{
          const menus=document.querySelectorAll('.month-range .ui-Dropdown-dropdown');
          if(menus.length!==1)return false;
          const input=menus[0].closest('.ui-Dropdown-container').querySelector('input');
          input.dispatchEvent(new Event('blur'));
          return !menus[0].isConnected;
        }),true);
        staleOption={id:target.id,ownerNodeId:target.ownerNodeId,name:target.name};
        try{return await engine.act(target,action,value,...args);}
        catch(error){
          assert.equal(error.message,'STALE_CONTROL');
          staleOption.detached=true;
          throw error;
        }
      }
      if(staleOption && action==='choose' && target.ownerNodeId===staleOption.ownerNodeId){
        assert.notEqual(target.id,staleOption.id);
        assert.equal(target.name,staleOption.name);
        staleOption.relocated=true;
      }
      return engine.act(target,action,value,...args);
    }};
    let decisions=0,bindings=0,aliases=0,dateMatches=0,changed=false,aliasDismissals=0;
    const sections=new Set();
    const factsForForm=()=>{
      if(!flags.includes('--alternate-facts') && !reviewFields)return profile;
      const facts={...profile};
      const rename=(key,next,value=facts[key])=>{facts[next]=value;delete facts[key];};
      rename('label:是否接受岗位调剂','label:是否接受调剂',second?'不接受':'接受');
      for(const index of [1,2]){
        const prefix='label:教育经历['+index+'].';
        if(second)rename(prefix+'学历',prefix+'学位',index===1?'学士':'研究生');
        else rename(prefix+'学历',prefix+'学历层次',index===1?'工学学士':'工学硕士');
        rename(prefix+'成绩分位',prefix+'成绩排名',index===1?'4 / 10':'18%');
        rename(prefix+'专业学习方向/研究方向',prefix+'研究方向');
        rename(prefix+'主要课程',prefix+'主修 / 相关课程（成绩单）',facts[prefix+'主要课程']+'（95 分）。填写时只写课程。');
        const award='label:竞赛获奖['+index+'].';
        rename(award+'获奖时间',award+'时间');
      }
      if(reviewFields){
        delete facts['label:预计获取双证时间'];
        delete facts['label:我确认开始填写'];
        delete facts['label:你通过什么渠道了解示例科技'];
        facts['label:教育经历[2].成绩排名']='30%';
      }
      return facts;
    };
    const fill=(uploadProofs,supplement)=>runAgent({engine:probe,url,profile:{...factsForForm(),...supplement},uploadProofs,
      allowFixture:true,signal:AbortSignal.timeout(480000),
      decide:async(_model,instruction,observation,signal)=>{
        decisions++;
        if(observation.task==='match' && observation.controls[0].groupLabel==='请选择你熟练使用的软件工具'){
          assert.deepEqual(observation.controls[0].options,['Git','Excel','Docker']);
          assert.deepEqual(observation.fields,['label:熟练掌握的工具']);
          assert.equal(skillGap,false);
        }
        if(observation.task==='match' && observation.controls[0].type==='year-month'){
          dateMatches++;
          assert.equal(observation.controls[0].name,'预计取得毕业证和学位证的月份');
          assert.ok(observation.fields.includes('label:预计获取双证时间'));
          assert.ok(observation.fields.includes('label:预计答辩时间'));
          assert.ok(!observation.fields.includes('label:出生日期'));
        }
        if(observation.task==='section'){
          const awards=observation.heading==='Honors and distinctions';
          if(awards)assert.equal(observation.categories.find(group=>group.category==='竞赛获奖')?.matches.length,2);
          const initial=!sections.has(observation.heading);
          sections.add(observation.heading);
          if(awards && initial && !liveDecision)return {action:'review'};
        }
        if(observation.task==='aliases'){
          assert.ok(!JSON.stringify(observation).includes('大学英语六级'));
          if(flags.includes('--stale') && observation.question==='英语证书'){
            // Dismiss the menu while the model compares the labels. Returning
            // a valid mapping must not permit a click on a discarded option.
            assert.equal(await page.evaluate(manualChoice=>{
              const panel=document.querySelector('.ui-Dropdown-dropdown');
              if(!panel?.innerText.includes('CET-6'))return false;
              if(manualChoice){
                const option=[...panel.querySelectorAll('.option-label')].find(el=>el.innerText===manualChoice);
                option?.click();
              }else panel.closest('.ui-Dropdown-container').querySelector('input').dispatchEvent(new Event('blur'));
              return !panel.isConnected;
            },manualChoice),true);
            aliasDismissals++;
          }
          if(variant && !changed && observation.question==='用工形式'){
            changed=true;
            await page.evaluate(varyOptions);
          }
          aliases++;
        }
        const answer=liveDecision?await liveDecision(instruction,observation,signal):testDecision(observation);
        if(observation.task==='section')console.log(name,observation.heading,
          answer.action==='section' && observation.categories.some(c=>c.category===answer.category)?answer.category:'review');
        if(answer.action==='match')bindings++;
        return answer;
      },
      emit:event=>{if(trace && event.info && !event.info.includes('观察 '))console.log(name,event.info);}});
    const uploads=new Map();
    const result=await fill(uploads);
    if(rapid){
      assert.ok(lostSearchOption);
      assert.equal(await page.evaluate(()=>window.lostQueries),2);
    }
    assert.ok(decisions>0 && bindings>=4,'Both rows require semantic matches for a picker and a textarea');
    assert.ok(aliases>0,'An unmatched option must trigger semantic comparison');
    const report=await page.evaluate(()=>window.campusReport());
    const score=practiceScore(reviewFields?{...profile,'label:你通过什么渠道了解示例科技':''}:profile,report);
    if(variant){
      assert.deepEqual(sections,new Set(['求学轨迹','Honors and distinctions']));
      const additional=await page.evaluate(questionResults);
      console.log(name,'Additional controls',{changed,aliases,additional});
      assert.ok(changed);
      assert.equal(dateMatches,1,'Year and month must share the same decision');
      const expected=partial && second?{...extraExpected,tools:['Excel'],languages:['Go']}:
        skillGap?{...extraExpected,tools:[]}:extraExpected;
      assert.deepEqual(additional,expected);
    }
    if(flags.includes('--blur'))assert.equal(await page.evaluate(()=>window.lostOneOpening && window.lostOneQuery && window.lostOneYear),true);
    await capture('result');
    console.log(JSON.stringify({name,liveGPT:Boolean(liveDecision),decisions,bindings,aliases,dateMatches,
      seconds:Math.round((performance.now()-started)/1000),steps:result.steps,verified:result.verified,tools:result.toolStats,
      questions:[report.filled,report.required],answers:[report.filledControls,report.requiredControls],app:result.coverage,
      missing:report.missing,status:result.status,reasons:result.reasons,submitted:report.attempts,events:report.events.length,score,
      supplements:result.supplements?.map(field=>field.label)}));
    if(trace)console.log(JSON.stringify(report.values));
    assert.equal(report.attempts,0);assert.ok(!report.events.some(item=>['sync-change','country-code','removed'].includes(item)));
    if(reviewFields){
      assert.deepEqual(report.missing,['预计获取双证时间','教育信息填写说明','成绩分位']);
      assert.deepEqual(score.mismatches,['个人信息 · 预计获取双证时间','个人信息 · 教育信息填写说明','教育背景 1 · 成绩分位']);
      assert.equal(report.filledControls,31);
      assert.equal(report.filled,24);
      assert.equal(result.status,'needs_review');
      assert.equal(result.coverage.filled,31);
      assert.equal(result.coverage.required,35);
      assert.deepEqual(result.questions,{filled:24,required:27});
      assert.deepEqual(result.reviewItems.map(item=>item.code).sort(),['DECLARATION_REVIEW','OPTION_AMBIGUOUS']);
      assert.equal(result.reviewItems.find(item=>item.code==='OPTION_AMBIGUOUS').section,'教育经历 1');
      assert.equal(result.coverage.missing.length,3);
      assert.ok(result.coverage.missing.includes('预计获取双证时间（年月）'));
      assert.deepEqual(result.supplements?.filter(item=>item.type==='month'),[
        {key:'label:预计获取双证时间',label:'预计获取双证时间（年月）',type:'month'},
      ]);
      assert.equal(result.browserReview.length,2);
      assert.ok(result.reasons.includes('OPTION_AMBIGUOUS'));
      // Returning to an existing application can leave the file card in
      // place while replacing the resume clears a previously verified rank.
      await page.evaluate(()=>{
        const input=document.querySelector('.file_upload input[type=file]');
        input.value='';
        input.closest('.file_upload').querySelector('button').setAttribute('aria-label','重新上传简历');
        input.closest('.apply-field').querySelector('.describe').textContent='上传简历后，自动解析并填充申请表。';
        input.addEventListener('change',()=>{
          const rank=fields.filter(field=>field.key==='成绩分位' && field.wrap.isConnected)[1];
          rank.ctrl.replaceChildren();
          rank.answers=[];
          menu(rank.ctrl,['1%-10%','10%-30%','30%-50%','50%-100%'],bind(rank));
          record('parser-reset');
        },{once:true});
      });
      assert.ok((await engine.snapshot()).controls.some(control=>control.attachment==='resume' && control.autoParse));
      const openings=[];
      const perform=probe.act;
      probe.act=async(target,action,...args)=>{
        if(action==='click' && target.name==='成绩分位')openings.push(target.record?.position);
        return perform(target,action,...args);
      };
      let rankChoices=0;
      probe.actPicker=async(owner,...args)=>{
        if(owner.name==='成绩分位'){
          assert.equal(owner.record?.position,2);
          rankChoices++;
        }
        return engine.actPicker(owner,...args);
      };
      const continuation=new Map();
      const restored=await fill(continuation);
      const saved=await page.evaluate(()=>window.campusReport());
      assert.deepEqual(openings,[2,1]);
      assert.equal(rankChoices,1);
      assert.equal(saved.events.filter(event=>event==='parser-reset').length,1);
      assert.equal(saved.values['教育背景'][1]['成绩分位'],report.values['教育背景'][1]['成绩分位']);
      assert.deepEqual(saved.missing,report.missing);
      assert.equal(saved.attempts,0);
      assert.equal(restored.coverage.filled,31);
      assert.deepEqual(restored.coverage.missing, result.coverage.missing,JSON.stringify(restored.coverage));
      console.log('PASS resume reparse restored only the unambiguous education rank',name);
      assert.ok(continuation.has('resume'));
      const dateKey='label:预计获取双证时间';
      const supplemented=await fill(continuation,{[dateKey]:profile[dateKey]});
      const final=await page.evaluate(()=>window.campusReport());
      assert.equal(final.events.filter(event=>event==='file-card').length,saved.events.filter(event=>event==='file-card').length);
      assert.deepEqual(final.missing,['教育信息填写说明','成绩分位']);
      assert.equal(final.filled,25);
      assert.equal(supplemented.coverage.filled,33);
      assert.equal(supplemented.browserReview.length,2);
      assert.equal(final.attempts,0);
      console.log('PASS one month supplied, two controls restored, no repeated upload',name);
      return;
    }
    assert.deepEqual(score.mismatches,manualConflict?['个人信息 · 英语证书']:[]);
    if(flags.includes('--stale')){
      assert.ok(staleOption?.detached && staleOption.relocated);
      assert.equal(aliasDismissals,1);
    }
    assert.equal(score.total,40);
    assert.ok(result.toolStats.runs>=1 && result.toolStats.modelTurns>=4);
    for(const name of ['reveal','open','choose','fill'])assert.ok(result.toolStats.actions[name]>=1,name);
    assert.equal(score.unexpected,false);
    assert.equal(report.values['更新说明'][0]['同步更新我的简历'],true);
    assert.equal(report.values['申请信息'][0]['推荐码'],'');
    assert.equal(report.values['教育背景'].length,2);
    assert.equal(report.values['获奖经历'].length,2);
    assert.equal(report.required,27);
    assert.equal(report.requiredControls,35);
    assert.equal(report.filled,gaps?24:27);
    assert.equal(report.filledControls,gaps?32:35);
    // Two intentionally conflicting multi-selects are populated on the
    // site but must not count as completed by the application.
    assert.equal(result.coverage.filled,report.filledControls+extraRequired-Number(skillGap)-(partial && second?2:0));
    assert.equal(result.coverage.required,report.requiredControls+extraRequired);
    assert.equal(result.draft,'unconfirmed');
    assert.ok(report.events.includes('calendar-page'));
    assert.ok(report.events.filter(event=>event==='search').length>=4);
    assert.deepEqual(report.events.filter(event=>['year','month','day'].includes(event)),['year','month','day']);
    assert.equal(report.events.filter(event=>event==='added').length,2);
    assert.equal(report.events.filter(event=>event==='file-ready').length,2);
    if(manualConflict){
      assert.equal(report.values['个人信息'][0].英语证书,'CET-4');
      assert.equal(result.status,'needs_review');
      assert.deepEqual(result.reasons,['EXISTING_VALUE_REVIEW']);
      assert.ok(result.browserReview.includes('英语证书'));
      return;
    }
    if(partial && second){
      assert.equal(result.status,'needs_review');
      assert.ok(result.reasons.includes('EXISTING_VALUE_REVIEW'));
      assert.ok(result.browserReview.includes('编程语言'));
      assert.ok(result.browserReview.includes('请选择你熟练使用的软件工具'));
      return;
    }
    if(!gaps){
      assert.equal(result.status,'review');
      assert.deepEqual(result.reasons,[]);
      return;
    }
    assert.equal(result.status,'needs_review');
    assert.deepEqual(result.reasons,['MISSING_VALUE']);
    assert.equal(report.values['个人信息'][0]['你通过什么渠道了解示例科技'],'公司官方招聘号');
    const expected=new Map([['label:是否接受岗位调剂',2],
      ['label:教育经历[1].成绩分位',4],['label:教育经历[2].成绩分位',4]]);
    const skillKey='label:请选择你熟练使用的软件工具';
    if(skillGap)expected.set(skillKey,3);
    const fields=result.supplements||[];
    assert.deepEqual(fields.map(item=>item.key).sort(),[...expected.keys()].sort());
    completeProfile=await sampleProfile(second);
    for(const {key,options} of fields){
      assert.equal(options?.length,expected.get(key),key);
      if(key===skillKey){
        assert.ok(extraExpected.tools.every(label=>options.includes(label)));
        profile[key]=extraExpected.tools.join('、');
        continue;
      }
      assert.ok(options.includes(completeProfile[key]),key);
      profile[key]=completeProfile[key];
    }
    const resumed=await fill(uploads);
    const after=await page.evaluate(()=>window.campusReport());
    assert.equal(after.events.filter(event=>event==='file-ready').length,2);
    const finalScore=practiceScore(profile,after);
    console.log(JSON.stringify({name,resumed:resumed.status,reasons:resumed.reasons,coverage:resumed.coverage,score:finalScore}));
    assert.equal(resumed.status,'review');
    assert.deepEqual(resumed.coverage,{required:35+extraRequired,filled:35+extraRequired,invalid:0,missing:[]});
    assert.deepEqual(finalScore.mismatches,[]);
    if(variant)assert.deepEqual(await page.evaluate(questionResults),extraExpected);
    assert.equal(finalScore.attempts,0);
    assert.equal(finalScore.unexpected,false);
    assert.equal(after.events.filter(event=>event==='added').length,2);
    await capture('resumed');
  }finally{
    await engine.close();await page.close().catch(()=>{});
    await discardSample(profile);await discardSample(completeProfile);
  }
}
async function exercise(liveDecision){
  const host=await openChrome(root,{headless:true});
  try{
    const results=await Promise.allSettled(samples.map(second=>run(host,second,liveDecision)));
    for(const item of results)if(item.status==='rejected'){console.error(item.reason);process.exitCode=1;}
  }finally{await host.close();}
}

if(flags.includes('--live-gpt') && (trace || flags.includes('--inspect')))
  throw Error('Use test:live:variant without tracing.');
await exercise(flags.includes('--live-gpt')?await liveDecision(flags):undefined);
