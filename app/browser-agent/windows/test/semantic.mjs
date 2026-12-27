import assert from 'node:assert/strict';
import { makeEngine } from '../engine.mjs';
import { runAgent } from '../agent.mjs';

// A separate, late-rendered form. The page and the sample profile use
// different wording and contain no site-specific hints for the agent.
export const semanticPage='<!doctype html><html lang="zh-CN"><meta charset="utf-8">'+
  '<style>body{max-width:520px;margin:auto}label,button,[role=option]{display:block;padding:14px}'+
  '[role=option]{cursor:pointer}[aria-selected=true]{background:#bde9aa}textarea{min-height:120px}</style>'+
  '<main><h1>在线招聘申请</h1><form><section><h2>基本资料</h2><label>申请人姓名<input required></label></section>'+
  '<section style="min-height:165vh"><p>以下为岗位介绍和团队说明</p></section>'+
  '<section id="more"><h2>技术能力问卷</h2></section><button type="button" id="save">保存草稿</button>'+
  '<output></output><button type="submit">提交申请</button></form></main>'+
  '<script>('+installQuestionnaire.toString()+')()</script></html>';

function installQuestionnaire(){
  const query=selector=>document.querySelector(selector);
  const multiple='你日常使用过哪些数据库产品';
  const questionnaire=query('#more');
  window.seen=[];
  const observer=new IntersectionObserver(entries=>{
    if(!entries.some(entry=>entry.isIntersecting))return;
    observer.disconnect();
    questionnaire.setAttribute('aria-busy','true');
    setTimeout(()=>{
      questionnaire.insertAdjacentHTML('beforeend','<label>请用几句话概括自己的工作优势<textarea id="strength" required></textarea></label>'+
        '<label>公开代码仓库的网址<input id="code" type="url" required></label>'+
        '<label>你最常用的后端开发语言<input id="primary" readonly required role="combobox" aria-expanded="false" aria-controls="languages"></label>'+
        '<label>'+multiple+'<input id="databases" readonly required role="combobox" aria-expanded="false" aria-controls="products"></label>'+
        '<label>其他说明<input id="other" readonly value="已保留"></label>'+
        '<label><input id="market" type="checkbox">订阅技术营销简报</label>');
      document.body.insertAdjacentHTML('beforeend','<div id="languages" role="dialog" hidden><input type="search" aria-label="搜索"><ul role="listbox"></ul></div>'+
        '<div id="products" role="listbox" aria-multiselectable="true" hidden></div>');
      const primary=query('#primary'),products=query('#products'),databases=query('#databases'),languages=query('#languages');
      const hide=(input,menu)=>{input.setAttribute('aria-expanded','false');menu.hidden=true;};
      const show=(input,menu)=>{input.setAttribute('aria-expanded','true');menu.hidden=false;};
      primary.onclick=()=>{
        hide(databases,products);show(primary,languages);
        const filter=languages.querySelector('input'),list=languages.querySelector('ul');
        const render=options=>{
          list.replaceChildren();
          for(const name of options){
            const el=document.createElement('li');el.setAttribute('role','option');el.innerText=name;
            el.onclick=()=>{primary.value=name;hide(primary,languages);window.seen.push('primary');};
            list.append(el);
          }
        };
        render(['Ruby','Rust']);
        filter.oninput=()=>{window.seen.push('search');setTimeout(()=>render(['Python','Java','Rust'].filter(x=>x.includes(filter.value))),550);};
      };
      databases.onclick=()=>{
        hide(primary,languages);show(databases,products);
        products.replaceChildren();
        for(const name of ['Redis','MySQL','PostgreSQL','SQLite']){
          const el=document.createElement('span');el.setAttribute('role','option');el.innerText=name;
          el.onclick=()=>el.setAttribute('aria-selected',String(el.getAttribute('aria-selected')!=='true'));
          products.append(el);
        }
        const apply=document.createElement('button');apply.innerText='应用选择';apply.type='button';
        apply.onclick=()=>{
          databases.value=[...products.querySelectorAll('[aria-selected=true]')].map(el=>el.innerText).join('、');
          hide(databases,products);window.seen.push('multiple');
        };
        products.append(apply);
      };
      window.seen.push('mounted');
      questionnaire.removeAttribute('aria-busy');
    },650);
  });
  observer.observe(questionnaire);
  window.answers=()=>[query('input').value,query('#strength')?.value,query('#code')?.value,
    query('#primary')?.value,query('#databases')?.value,query('#other')?.value,query('#market')?.checked];
  query('form').onsubmit=event=>{event.preventDefault();window.seen.push('submit');};
  query('#save').onclick=async()=>{
    const output=query('output');
    output.innerText='保存中';
    const response=await fetch(location.pathname+'/draft',{method:'POST',body:JSON.stringify(window.answers())});
    if(response.ok)output.innerText='草稿已保存';
  };
}

export async function checkSemantic(host,name,index,port,saved,model,decide){
  const earlyDone=process.argv.includes('--early-done');
  const route='semantic-'+name,url='http://127.0.0.1:'+port+'/'+route;
  const page=await host.tab(url),engine=await makeEngine(host,page);
  const profile={
    name:index?'合成测试乙':'合成测试甲',
    'label:个人优势简述':'测试复杂页面。\n开发本机工具。',
    'label:代码仓库地址':'https://example.test/repository-'+index,
    'label:后端主力语言':index?'Python':'Java',
    'label:数据库技术栈':index?'Redis、PostgreSQL':'MySQL、SQLite',
  };
  const expected=[...Object.values(profile),'已保留',false];
  const links=new Map([
    ['请用几句话概括自己的工作优势','label:个人优势简述'],
    ['公开代码仓库的网址','label:代码仓库地址'],
    ['你最常用的后端开发语言','label:后端主力语言'],
    ['你日常使用过哪些数据库产品','label:数据库技术栈'],
  ]);
  const mapped=new Set();let triedWrong=false;
  try{
    const result=await runAgent({engine,url,profile,model,allowFixture:true,signal:AbortSignal.timeout(decide?270000:125000),
      emit:event=>{if(process.argv.includes('--trace') && event.info)console.log(name,event.info);},
      decide:async(config,instruction,input,signal)=>{
        for(const value of Object.values(profile))assert.ok(!JSON.stringify(input).includes(value));
        const unknown=input.controls.find(c=>links.has(c.name) && !c.hasValue && !c.suggestedKeys.length);
        let response;
        if(earlyDone && input.task!=='match')response={action:'done'};
        else if(decide)response=await decide(config,instruction,input,signal);
        else if(unknown){
          assert.ok(unknown.actions.includes('match'));
          response={action:'match',ref:unknown.ref,key:earlyDone || triedWrong?links.get(unknown.name):'name'};
          triedWrong=true;
        }else response={action:'done'};
        if(response.action==='match')mapped.add(response.key);
        if(process.argv.includes('--trace'))console.log(name,response.action,response.key||'');
        return response;
      }});
    const {seen,answers}=await page.evaluate(()=>({seen:window.seen,answers:window.answers()}));
    const draft=JSON.parse(saved.get('/'+route+'/draft')||'[]');
    console.log(JSON.stringify({engine:name,model:decide?'live':'simulated',semanticMatches:[...links.values()].filter(key=>mapped.has(key)).length,
      actions:seen,required:result.coverage,steps:result.steps,status:result.status,draft:result.draft,reasons:result.reasons}));
    assert.equal(seen.includes('submit'),false);
    for(const action of ['mounted','primary','search','multiple'])assert.ok(seen.includes(action));
    assert.deepEqual(answers,expected);assert.deepEqual(draft,expected);
    assert.equal(result.draft,'confirmed');assert.equal(result.coverage.filled,5);
    if(!decide)assert.ok(triedWrong && [...links.values()].every(key=>mapped.has(key)));
  }finally{await engine.close();await page.close().catch(()=>{});}
}
