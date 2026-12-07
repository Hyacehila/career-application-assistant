import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { basename, isAbsolute } from 'node:path';
import { stat } from 'node:fs/promises';
import { vercelClient } from './vercel.mjs';
import { attachmentInfo } from './attachments.mjs';
const inputRoles=new Set(['textbox','searchbox','combobox','spinbutton','checkbox','radio','Date','DateTime','button','link','option','tab','DisclosureTriangle','listbox','switch','menuitem']);
const forbid=/最终提交|完成投递|发送简历|一键申请|一鍵申請|立即申请|提交成功|确认发送|确认报名|申请即投递|background check|privacy|terms of service|marketing consent|确认投递|确认申请|提交(?:申请|简历|前预览)|投递简历|发送申请|完成申请|最终确认|立即投递|一键投递|submit|apply now|confirm|finish application|背景调查|隐私政策|同意协议|验证码|密码|sign in|log in|删除|撤回|账号绑定/iu;
const editor=/编辑|修改|展开|收起|添加|新增|填写|选择|下一步.{1,3}(?:教育|项目|工作|实习|基本)|edit|expand|add |select|start application|申请职位|保存草稿|save draft/iu;
export async function makeEngine(name,host,page){
  const client=name==='agent-browser'?vercelClient(host.endpoint,page.targetId):null;
  if(client)await client.bind();
  async function onNode(id,fn,...args){
    const {object}=await page.cdp('DOM.resolveNode',{backendNodeId:id});
    try{
      const result=await page.cdp('Runtime.callFunctionOn',{objectId:object.objectId,functionDeclaration:fn.toString(),
        arguments:args.map(value=>({value})),returnByValue:true});
      if(result.exceptionDetails)throw Error('STALE_CONTROL');return result.result.value;
    }finally{await page.cdp('Runtime.releaseObject',{objectId:object.objectId}).catch(()=>{});}
  }
  async function snapshot(){
    const ax=await page.snapshot();
    const native=client?await client.snapshot():null;
    const nodes=ax.nodes.filter(n=>inputRoles.has(n.role) && !n.disabled);
    const controls=[];
    for(const n of nodes){
      const refs=native?Object.entries(native.refs||{}).filter(([,v])=>v.name===n.name && v.role===n.role):[];
      const uniqueRef=refs.length===1 && nodes.filter(m=>m.name===n.name && m.role===n.role).length===1;
      const meta=await onNode(n.id,function(){
        const el=this;if(!el.isConnected || el.ownerDocument!==window.top.document || !el.checkVisibility() || el.matches(':disabled,[readonly],[aria-disabled=true]'))return;
        const region=el.closest('fieldset,section,article,[role=region],[role=group]');
        const heading=region?.getAttribute('aria-label') || region?.querySelector('legend,h2,h3,h4')?.textContent || '';
        const described=(el.getAttribute('aria-describedby')||'').split(/\s+/).map(id=>document.getElementById(id)?.innerText||'').join(' ');
        return {tag:el.tagName,type:el.type||'',label:el.getAttribute('aria-label')||el.title||el.placeholder||'',
          heading:heading.trim().slice(0,100),warning:[described,el.title,region?.querySelector(':scope > h2,:scope > h3,:scope > legend')?.textContent,el.parentElement?.querySelector(':scope > small,:scope > p')?.innerText].filter(Boolean).join(' '),
          value:el.type==='password'?'':el.value??el.textContent?.trim()?.slice(0,80),
          form:!!el.form,expanded:el.getAttribute('aria-expanded'),checked:el.checked,required:el.required||el.getAttribute('aria-required')==='true',
          selectedText:el.selectedOptions?.[0]?.text,opts:el.tagName==='SELECT'?Array.from(el.options,o=>o.text):undefined,
          href:el.closest('a[href]')?.href,menu:el.getAttribute('aria-haspopup'),editable:el.isContentEditable,
          opens:el.getAttribute('aria-controls'),isButton:el.matches('button[type=button],[role=button],summary')};
      }).catch(()=>null);
      if(!meta)continue;
      const ref=native && uniqueRef?'@'+refs[0][0]:'node-'+n.id;
      controls.push({...meta,ref,id:n.id,name:n.name||meta.label,role:n.role});
    }
    const body=ax.nodes.filter(n=>['heading','StaticText','alert','status'].includes(n.role)).map(n=>n.name).join('\n');
    const login=ax.nodes.some(n=>n.role==='dialog' && /登录|sign in|verification/i.test(n.name)) ||
      await page.evaluate(()=>[...document.querySelectorAll('dialog,[role=dialog],[aria-modal=true]')].some(el=>el.checkVisibility() && /登录|扫码|sign in|log in/iu.test(el.innerText)));
    return {url:ax.url,title:ax.title,controls,body,login};
  }
  async function inspect(target){
    return onNode(target.id,function(){
      const wrap=this.closest('fieldset,section,article,[role=group],.form-item,.form-field')||this.parentElement;
      return {hint:this.title||'',placeholder:this.placeholder||'',description:this.getAttribute('aria-description')||'',
        section:wrap?.querySelector('legend,h2,h3,h4')?.textContent||'',nearby:wrap?.innerText?.slice(0,1600)||''};
    });
  }
  async function scroll(direction){
    return page.evaluate(d=>{
      const before=window.scrollY;window.scrollBy({top:(d==='up'?-1:1)*window.innerHeight*.8,behavior:'instant'});
      return window.scrollY!==before;
    },direction);
  }
  async function act(target,verb,value,pageUrl){
    if((await page.info()).url!==pageUrl)throw Error('PAGE_CHANGED');
    const name=target.name+' '+target.label+' '+target.warning;
    if(target.type==='password' || forbid.test(name))throw Error('ACTION_REVIEW');
    const opensForm=verb==='click' && /^(申请职位|start application)$/iu.test(target.name.trim());
    if(verb==='click'){
      if(!editor.test(name) && !target.menu && !target.opens && target.expanded!=='false' && target.role!=='combobox' && target.role!=='DisclosureTriangle')throw Error('ACTION_REVIEW');
      if((target.type==='submit' && (target.form || !opensForm)) || target.form && opensForm || target.href && new URL(target.href).origin!==new URL(pageUrl).origin)throw Error('ACTION_REVIEW');
      if(!target.isButton && !(opensForm && target.tag==='BUTTON') && !target.href && !['combobox','tab','DisclosureTriangle'].includes(target.role))throw Error('ACTION_REVIEW');
    }else if(verb==='choose'){
      if(target.role==='option' && target.name!==value)throw Error('OPTION_UNAVAILABLE');
      if(target.role==='radio' && target.name!==value)throw Error('OPTION_UNAVAILABLE');
      if(target.tag==='SELECT' && !target.opts.includes(value))throw Error('OPTION_UNAVAILABLE');
      if(!['option','radio'].includes(target.role) && target.tag!=='SELECT')throw Error('OPTION_UNAVAILABLE');
    }else if(verb==='upload'){
      if(target.type!=='file' || !isAbsolute(value) || !(await stat(value).catch(()=>null))?.isFile())throw Error('ATTACHMENT_REVIEW');
      const m=await onNode(target.id,attachmentInfoMethod());
      if(!m || m.problem || !(m.empty || m.replace && m.files.length===1))throw Error('ATTACHMENT_REVIEW');
    }else if(verb==='fill'){
      if(!['text','email','url','tel','number','date','month','textarea'].includes(target.type) && !target.editable)throw Error('ACTION_REVIEW');
      if(target.value?.trim() && target.value!==value)throw Error('EXISTING_VALUE_REVIEW');
    }else throw Error('ACTION_REVIEW');
    const mark='cd-'+randomUUID();
    const selector='[data-careerdesk-action="'+mark+'"]';
    const ready=await onNode(target.id,function(mark,url){
      if(!this.isConnected || !this.checkVisibility() || location.href!==url || this.matches(':disabled,[readonly],[aria-disabled=true]'))return false;
      if(this.hasAttribute('data-careerdesk-action'))return false;
      this.setAttribute('data-careerdesk-action',mark);this.scrollIntoView({block:'nearest'});return true;
    },mark,pageUrl);
    if(!ready)throw Error('STALE_CONTROL');
    let release;
    try{
      if(opensForm){
        const details=await page.evaluate(()=>/职位描述|岗位职责|job description|responsibilities/iu.test(document.body.innerText) &&
          ![...document.querySelectorAll('input[type=email],input[type=tel],textarea,dialog,[role=dialog]')].some(el=>el.checkVisibility()));
        if(!details)throw Error('ACTION_REVIEW');
        release=await host.protectEntry(page);
      }
      if(client){
        let args;
        if(verb==='fill')args=['fill',selector,value];
        else if(verb==='upload')args=['upload',selector,value];
        else if(verb==='choose' && target.tag==='SELECT'){
          const option=await onNode(target.id,function(v){return [...this.options].find(o=>o.text===v)?.value;},value);
          args=['select',selector,option];
        }else args=['click',selector];
        await client.act(args);
      }else if(verb==='upload')await page.cdp('DOM.setFileInputFiles',{backendNodeId:target.id,files:[value]});
      else if(verb==='fill' || verb==='choose' && target.tag==='SELECT'){
        await onNode(target.id,function(v){
          if(this.isContentEditable)this.textContent=v;
          else {
            const wanted=this.tagName==='SELECT'?[...this.options].find(o=>o.text===v)?.value:v;
            const setter=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(this),'value')?.set;
            if(!setter)throw Error();setter.call(this,wanted);
          }
          this.dispatchEvent(new Event('input',{bubbles:true}));this.dispatchEvent(new Event('change',{bubbles:true}));this.blur();
        },value);
      }else {
        const point=await onNode(target.id,function(){
          const r=this.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
          return this.contains(document.elementFromPoint(x,y))?{x,y}:null;
        });
        if(!point)throw Error('CONTROL_OBSCURED');await page.clickAt(point.x,point.y);
      }
      if(verb==='fill' && !target.editable)await onNode(target.id,function(){this.blur();}).catch(()=>{});
    }finally{if(release){await delay(500);await release();}await onNode(target.id,function(m){if(this.getAttribute('data-careerdesk-action')===m)this.removeAttribute('data-careerdesk-action');},mark).catch(()=>{});}
  }
  function attachmentInfoMethod(){return {toString:()=> 'function(){return ('+attachmentInfo.toString()+')(this);}'};}
  async function verifyUpload(target,value){
    const meta=await onNode(target.id,attachmentInfoMethod()).catch(()=>null);
    return meta && !meta.problem && meta.files.length===1 && meta.files[0]===basename(value) && meta.acknowledged;
  }
  return {snapshot,inspect,scroll,act,verifyUpload,attachmentMatches:async(t,k)=>(await onNode(t.id,attachmentInfoMethod()))?.key===k,close:async()=>{if(client)await client.close();}};
}
