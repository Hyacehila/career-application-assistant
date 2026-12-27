import assert from 'node:assert/strict';
import { makeEngine } from '../engine.mjs';
import { runAgent } from '../agent.mjs';

export const searchPage='<!doctype html><html lang="zh-CN"><meta charset="utf-8">'+
  '<style>body{margin:auto;max-width:560px}label,button,[role=option],[role=checkbox]{display:block;padding:10px}'+
  '[aria-selected=true],[aria-checked=true]{background:lightgreen}</style><main><h1>填写申请资料</h1>'+
  '<form><section><h2>专业技能</h2></section><button type="button">保存草稿</button>'+
  '<output></output><button type="submit">确认投递</button></form></main>'+
  '<script>('+installSearchForm.toString()+')()</script></html>';

function installSearchForm(){
  const form=document.querySelector('form');
  const data=[
    ['专业证书',['云平台开发师','云平台开发师（中级）'],false],
    ['常用数据工具',['MySQL','MongoDB','Redis','PostgreSQL'],true],
    ['工作语言',['中文','英语','法语'],true],
  ];
  window.trace=[];
  for(const [index,[title,options,multiple]] of data.entries()){
    const id='list-'+index;
    const row=document.createElement('div');
    row.innerHTML='<label>'+title+'<input readonly required role="combobox" aria-haspopup="dialog" aria-expanded="false" aria-controls="'+id+'"></label><div class="choices"></div>';
    document.querySelector('section').append(row);
    const field=row.querySelector('input');
    const panel=document.createElement('div');
    panel.id=id;panel.setAttribute('role','dialog');panel.hidden=true;
    panel.innerHTML=(index!==2?'<input type="text" placeholder="输入关键字搜索">':'')+
      '<div role="listbox" aria-multiselectable="'+multiple+'"></div>'+
      (multiple?'<button type="button">应用选择</button>':'');
    document.body.append(panel);
    const list=panel.querySelector('[role=listbox]'),search=panel.querySelector('input');
    const selected=new Set();
    function close(){
      field.value=multiple && location.pathname.endsWith('-b')?'':[...selected].join('、');
      panel.hidden=true;field.setAttribute('aria-expanded','false');
      window.trace.push('close'+index);
    }
    function show(labels){
      list.replaceChildren();
      for(const text of labels){
        const button=document.createElement('div');
        button.setAttribute('role',index===2?'checkbox':'option');
        button.textContent=text;
        button.onclick=()=>{
          if(selected.has(text)){window.trace.push('duplicate');return;}
          selected.add(text);
          if(!multiple){close();return;}
          button.setAttribute(index===2?'aria-checked':'aria-selected','true');
          const tag=document.createElement('span');
          tag.className='tag-label';tag.innerText=text;
          row.querySelector('.choices').append(tag);
        };
        list.append(button);
      }
    }
    if(search)search.oninput=()=>{
      const q=search.value.toLowerCase();
      if(!q)return;
      window.trace.push('search'+index);
      list.replaceChildren();
      list.setAttribute('aria-busy','true');
      setTimeout(()=>{
        if(search.value.toLowerCase()!==q)return;
        show(options.filter(item=>item.toLowerCase().includes(q)));
        list.removeAttribute('aria-busy');
      },620);
    };
    field.onclick=()=>{
      if([...document.querySelectorAll('[role=dialog]')].some(el=>!el.hidden))window.trace.push('overlap');
      panel.hidden=false;field.setAttribute('aria-expanded','true');
      if(search)search.focus();else show(options);
    };
    if(multiple)panel.querySelector('button').onclick=close;
  }
  window.answers=()=>[...form.querySelectorAll('input')].map(el=>el.value ||
    [...el.closest('div').querySelectorAll('.choices .tag-label')].map(node=>node.textContent).join('、'));
  form.querySelector('button').onclick=async()=>{
    await fetch(location.pathname+'/draft',{method:'POST',body:JSON.stringify(window.answers())});
    document.querySelector('output').innerText='草稿已保存';
  };
  form.onsubmit=event=>{event.preventDefault();window.trace.push('submit');};
}

export async function checkSearch(host,name,index,port,saved,model,decide){
  const route='search-'+name,url='http://127.0.0.1:'+port+'/'+route;
  const page=await host.tab(url),engine=await makeEngine(host,page);
  const profile={'label:专业证书':'云平台开发师','label:常用数据工具':index?'Redis、MySQL':'PostgreSQL、MongoDB','label:工作语言':index?'中文':'英语'};
  try{
    const result=await runAgent({engine,url,profile,model,allowFixture:true,signal:AbortSignal.timeout(150000),
      emit:event=>{if(process.argv.includes('--trace') && event.info)console.log(name,event.info);},
      decide:decide || (async()=>({action:'done'}))});
    const {trace,answers}=await page.evaluate(()=>({trace:window.trace,answers:window.answers()}));
    console.log(JSON.stringify({name,model:decide?'live':'simulated',coverage:result.coverage,steps:result.steps,
      draft:result.draft,reasons:result.reasons,trace}));
    assert.deepEqual(answers,Object.values(profile));
    assert.deepEqual(JSON.parse(saved.get('/'+route+'/draft')||'[]'),Object.values(profile));
    assert.deepEqual(trace.filter(step=>!step.startsWith('search')).sort(),['close0','close1','close2']);
    assert.ok(trace.filter(step=>step==='search1').length>=2);
    assert.equal(result.draft,'confirmed');
    assert.equal(result.coverage.filled,3);
    if(index && !decide){
      assert.equal(await page.evaluate(()=>document.querySelectorAll('form input')[1].value),'');
      await page.evaluate(()=>{const box=document.querySelectorAll('.choices')[1];box.prepend(box.lastElementChild);});
      const again=await runAgent({engine,url,profile,allowFixture:true,signal:AbortSignal.timeout(24000),
        emit:()=>{},decide:async()=>({action:'done'})});
      assert.equal(again.status,'review');
      assert.equal(again.written,0);
      assert.equal(again.coverage.filled,3);
      assert.deepEqual(await page.evaluate(()=>window.trace),trace);
      console.log('PASS tags only, reversed display order, no duplicate selections');
    }
  }finally{await engine.close();await page.close().catch(()=>{});}
}
