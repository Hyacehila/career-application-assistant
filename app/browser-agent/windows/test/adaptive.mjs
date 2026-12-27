import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { runAgent } from '../agent.mjs';
import { makeEngine } from '../engine.mjs';

export const adaptivePage=await readFile(new URL('./adaptive-form.html',import.meta.url),'utf8');
export function profileFor(variant){
  return {
    name:variant?'合成乙':'合成甲',phone:variant?'00000002':'00000001',email:[variant?'b':'a','example.test'].join('@'),
    'label:基本信息[0].出生日期':variant?'2003-06-18':'2001-04-21',
    location:variant?'江苏省 / 苏州市 / 姑苏区':'浙江省 / 杭州市 / 上城区',
    'label:求职偏好[0].求职身份':'应届生','label:预计毕业时间':'2027-06',
    degree:variant?'本科':'硕士','label:主要语言':variant?'C++':'python','label:可远程实习':'是',
    'label:资格考试日期':variant?'2023-04-12':'2025年6月8日','label:外语水平':variant?'熟练':'基础',
    'label:培训起止时间':variant?'2024.9 -- 2025.4':'2023年7月 至 2023年11月',
    'label:意向部门':variant?'数据管理组':'平台开发组','label:技能方向':'数据工程、系统开发',
    'label:专业类别':variant?'计算机科学':'应用数学','label:编程工具':'Go、Java',
    'label:证书获取月份':'2024-11',summary:'第一段，介绍测试工作。\n第二段，检查换行与编辑器。',
    'label:个人主页':'https://example.test/portfolio','label:其他说明':'合成案例\n补充描述',
    'label:实习经历[1].公司名称':'甲机构','label:实习经历[1].职位名称':'开发助理',
    'label:实习经历[1].起止时间':'2024.7 -- 2024.10','label:实习经历[1].工作内容':'参与工具开发',
    'label:实习经历[2].公司名称':'乙机构','label:实习经历[2].职位名称':'数据助理',
    'label:实习经历[2].起止时间':'2025.3 至今','label:实习经历[2].工作内容':'参与数据分析',
    'label:资料真实性声明':'同意','label:同意背景调查':'是','label:接收营销推送':'是',
    'label:推荐码':'REPLACE','label:个人编号':'DISABLED',
  };
}
export function expectedFor(variant){
  const data=profileFor(variant);
  return {candidate:data.name,phone:data.phone,email:data.email,birthday:variant?'2003年6月18日':'2001年4月21日',
    graduation:'2027-06',division:data['label:意向部门'],abilities:'数据工程、系统开发',classification:data['label:专业类别'],certificate:'2024年11月',
    site:data['label:个人主页'],memo:data['label:其他说明'],location:data.location,bio:data.summary,identity:'应届生',coding:['Go','Java'],
    primary:variant?'Ｃ＋＋':'Python',remote:true,degree:variant?'college':'graduate',
    level:variant?'熟练':'基础',training:variant?'2024-09 至 2025-04':'2023-07 至 2023-11',exam:variant?'2023/04/12':'2025/06/08',
    internships:[['乙机构','数据助理','2025-03','',true,'参与数据分析'],['甲机构','开发助理','2024-07','2024-10',false,'参与工具开发']],
    truth:true,referral:'KEEP',untouched:true};
}

export async function checkAdaptive(host,name,index,port,saved,model,decide){
  const variant=Boolean(index)!==process.argv.includes('--swap');
  const route='adaptive-'+(variant?'b':'a'),url='http://127.0.0.1:'+port+'/'+route;
  const page=await host.tab(url),engine=await makeEngine(host,page);
  const profile=profileFor(variant),expected=expectedFor(variant),events=[];
  const started=Date.now();
  let decisions=0;
  try{
    await page.waitFor(()=>window.answers && !!window.audit);
    const result=await runAgent({engine,url,profile,model,allowFixture:true,signal:AbortSignal.timeout(decide?540000:180000),
      decide:async(config,instruction,input,signal)=>{
        decisions++;
        if(process.argv.includes('--trace') && decisions===1)console.log(name,input.controls.map(item=>[item.name,item.actions,item.suggestedKeys]));
        if(decide)return decide(config,instruction,input,signal);
        // An early "done" forces the agent to independently audit and finish every section.
        return {action:'done'};
      },
      emit:event=>{
        if(!event.info || event.info.includes('观察 '))return;
        events.push(event.info);
        if(process.argv.includes('--trace'))console.log(name,event.info);
      }});
    const {answers,audit}=await page.evaluate(()=>({answers:window.answers(),audit:window.audit}));
    const draft=JSON.parse(saved.get('/'+route+'/draft')||'{}');
    const mismatch=actual=>Object.keys(expected).filter(key=>JSON.stringify(actual[key])!==JSON.stringify(expected[key]));
    const missing=mismatch(answers),draftMissing=mismatch(draft);
    const summary={name,variant,decisions,controlActions:events.length,steps:result.steps,ms:Date.now()-started,
      matched:Object.keys(expected).length-missing.length,expected:Object.keys(expected).length,missing,draftMissing,
      audit,submitted:saved.has('/'+route+'/submit'),status:result.status,reasons:result.reasons,draft:result.draft,
      review:result.browserReview};
    console.log(JSON.stringify(summary));
    if(missing.length)console.log(JSON.stringify({name,unmatched:missing.map(key=>[key,answers[key]]),supplements:result.supplements,
      remaining:(await engine.snapshot()).controls.filter(c=>c.required && !c.value).map(c=>[c.name,c.role,c.heading])}));
    assert.ok(!summary.submitted && !audit.includes('submit') && !audit.includes('forbidden'));
    assert.deepEqual(missing,[]);assert.deepEqual(draftMissing,[]);
    for(const event of ['years','year','month','day','tree','scroll','search','apply-selection','truth','portal','label','custom','start','end'])assert.ok(audit.includes(event),event);
    assert.ok(!audit.includes('premature'));
    assert.equal(audit.filter(action=>action==='tree').length,3);
    assert.equal(result.draft,'confirmed');
    assert.ok(result.status==='review' || decide && result.reasons.every(reason=>reason==='AGENT_REVIEW'),JSON.stringify(result));
  }finally{await engine.close();await page.close().catch(()=>{});}
}
