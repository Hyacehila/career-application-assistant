import assert from 'node:assert/strict';
import { runAgent } from '../agent.mjs';
import { makeEngine } from '../engine.mjs';
import { experiencePlan } from '../experiences.mjs';

const data={
  'label:教育经历[1].学校名称':'甲校','label:教育经历[1].起止时间':'2019.09 -- 2023.06','label:教育经历[1].专业':'专业甲',
  'label:教育经历[2].学校名称':'乙校','label:教育经历[2].起止时间':'2023.09 -- 2026.07','label:教育经历[2].专业':'专业乙',
  'label:自我评价':'独立说明',
};
const scenarioOf=name=>name.split('-').at(-1);
export function orderPage(name){
  const scenario=scenarioOf(name);
  const same=['same','ambiguous','blank'].includes(scenario);
  const blank=scenario==='blank';
  const row=(letter,index,end)=>'<fieldset><legend>学习记录</legend>'+
    '<label>院校名称<select><option value="">请选择</option><option '+(!blank&&(letter==='甲'||same)?'selected':'')+'>甲校</option>'+
    '<option '+(!blank&&letter==='乙'&&!same?'selected':'')+'>乙校</option></select></label>'+
    '<label>入学时间<input type="month"></label>'+
    '<label>毕业日期<input type="date" value="'+(blank||scenario==='ambiguous'?'':end)+'"></label>'+
    '<label>专业<input></label><label>备注<textarea>保留'+index+'</textarea></label>'+
    (scenario==='missing'?'':scenario==='unsafe'?'<button>上移</button>':
      scenario==='down'?'<button type="button" data-dir="1">下移</button>':
      '<button type="button" aria-label="上移" data-dir="-1">↑</button>')+
    '<button type="button" onclick="window.removed=true">删除经历</button></fieldset>';
  return '<h1>招聘申请</h1><form onsubmit="window.sent=true;return false"><section><h2>教育背景</h2>'+
    row('甲',1,'2023-06-01')+(scenario==='partial'?'<button type="button" id="append">新增教育经历</button>':
      row('乙',2,'2026-07-01'))+'</section>'+
    '<label>自我评价<input id="summary"></label><button type="button" id="save">保存草稿</button>'+
    '<output id="status"></output><button>提交申请</button></form><script>'+
    'window.moves=0;window.readRows=()=>[...document.querySelectorAll("fieldset")].map(row=>[...row.querySelectorAll("input,textarea,select")].map(input=>input.value));'+
    'for(const button of document.querySelectorAll("[data-dir]"))button.onclick=()=>{window.moves++;'+
      (scenario==='inert'?'':'const row=button.closest("fieldset");setTimeout(()=>{if(button.dataset.dir==="-1")row.previousElementSibling.before(row);else row.nextElementSibling.after(row);},450);')+
    '};const add=document.getElementById("append");if(add)add.onclick=()=>{const first=document.querySelector("fieldset");'+
    'const next=first.cloneNode(true);next.querySelectorAll("input,textarea,select").forEach(el=>el.value="");'+
    'next.querySelector("[data-dir]").onclick=()=>{window.moves++;next.previousElementSibling.before(next);};add.before(next);};'+
    'document.getElementById("save").onclick=async()=>{await fetch("/'+name+'/draft",{method:"POST",body:JSON.stringify(window.readRows())});'+
    'document.getElementById("status").textContent="草稿已保存";};</script>';
}

export async function checkRecordOrder(host,name,port,saved){
  const [plan]=experiencePlan({'label:工作经历[1].结束日期':'2025-06-11','label:工作经历[2].结束日期':'2025年6月19日'});
  assert.equal(plan.rows[0][0],'label:工作经历[2].结束日期');
  const cases=['up','down','same','blank','partial','ambiguous','missing','unsafe','inert'];
  for(const scenario of cases){
    const route='order-'+name+'-'+scenario,url='http://127.0.0.1:'+port+'/'+route;
    const page=await host.tab(url),engine=await makeEngine(host,page);
    const same=['same','ambiguous','blank'].includes(scenario);
    const profile={...data,'label:教育经历[2].学校名称':same?'甲校':'乙校'};
    try{
      const original=await page.evaluate(()=>window.readRows());
      const result=await runAgent({engine,url,profile,allowFixture:true,emit:()=>{},
        signal:AbortSignal.timeout(25000),decide:async()=>({action:'done'})});
      const state=await page.evaluate(()=>({rows:window.readRows(),moves:window.moves,removed:!!window.removed,sent:!!window.sent,
        independent:document.getElementById('summary').value}));
      const context=JSON.stringify({name,scenario,result,state});
      assert.ok(!state.removed && !state.sent,context);
      assert.equal(state.independent,'独立说明',context);
      if(['up','down','same','blank','partial'].includes(scenario)){
        const newFirst=scenario!=='blank';
        assert.deepEqual(state.rows,[
          [same?'甲校':'乙校','2023-09','2026-07-01','专业乙',scenario==='partial'?'':'保留'+(newFirst?2:1)],
          ['甲校','2019-09','2023-06-01','专业甲','保留'+(newFirst?1:2)],
        ],context);
        assert.equal(state.moves,Number(newFirst),context);
        assert.equal(result.status,'review',context);
      }else{
        assert.deepEqual(state.rows,original,context);
        assert.equal(state.moves,Number(scenario==='inert'),context);
        assert.ok(result.reasons.includes('EXPERIENCE_ORDER_REVIEW'),context);
      }
      assert.equal(result.draft,'confirmed',context);
      assert.deepEqual(JSON.parse(saved.get('/'+route+'/draft')),state.rows);
    }finally{await engine.close();await page.close().catch(()=>{});}
  }
  console.log(JSON.stringify({engine:name,experienceOrder:'verified',scenarios:cases.length,submitted:false}));
}
