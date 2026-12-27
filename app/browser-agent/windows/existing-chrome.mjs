import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { CDP, Page } from '@browser_use/pi';
import { browserEndpoint, reserveWriter } from './chrome.mjs';
import { makeEngine } from './engine.mjs';

// Only Chrome's own local discovery file. No arbitrary port, copied browser
// profile, HTTP discovery, automated approval or launch fallback.
export async function existingEndpoint(){
  if(!process.env.LOCALAPPDATA)throw Error('CHROME_DEBUG_DISABLED');
  const file=path.join(process.env.LOCALAPPDATA,'Google','Chrome','User Data','DevToolsActivePort');
  try{return await browserEndpoint(file);}
  catch{throw Error('CHROME_DEBUG_DISABLED');}
}

async function connect(){
  const endpoint=await existingEndpoint();
  try{
    const cdp=await CDP.connect(endpoint,90000,false);
    const watches=new Map();
    cdp.observeEvent=(method,params,sessionId)=>{
      if(method==='Target.detachedFromTarget')watches.get(params.sessionId)?.stop('CHROME_DETACHED');
      else watches.get(sessionId)?.event(method,params);
    };
    return {endpoint,cdp,watches};
  }catch(error){
    throw Error(error.message==='CDP connection timed out.'?'CHROME_APPROVAL_TIMEOUT':'CHROME_APPROVAL_FAILED');
  }
}

// A single native permission prompt can serve multiple live tabs. No tab is
// kept attached while awaiting review. The last release closes our socket,
// never Chrome. A late approval after cancellation is discarded.
let pool;
function acquire(signal){
  const group=pool??={opening:connect(),users:0};
  group.users++;
  let finish;
  const cancelled=new Promise((_,reject)=>{finish=()=>reject(signal.reason);});
  signal.addEventListener('abort',finish,{once:true});
  return {
    ready:Promise.race([group.opening,cancelled]),
    release(){
      signal.removeEventListener('abort',finish);
      if(--group.users)return;
      if(pool===group)pool=undefined;
      void group.opening.then(host=>host.cdp.close(),()=>{});
    },
  };
}

async function bounded(operation,ms=1200){
  let timer;
  try{return await Promise.race([operation,new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(Error('CHROME_DISCONNECTED')),ms);
  })]);}
  finally{clearTimeout(timer);}
}

async function locate(cdp,url,pinned){
  const {targetInfos}=await bounded(cdp.send('Target.getTargets',{filter:[{type:'page'}]}),5000);
  const matches=targetInfos.filter(t=>t.type==='page' && !t.subtype && t.url===url);
  if(matches.length>1)throw Error('MULTIPLE_MATCHING_TABS');
  if(pinned && !matches.some(t=>t.targetId===pinned))throw Error('ORIGINAL_TAB_LOST');
  if(!matches.length)throw Error('OPEN_TAB_MISSING');
  return matches[0].targetId;
}

// Runs in an isolated world. Only a fixed signal is sent out. Never capture
// the key, clipboard, typed text or field values. The listener is removed
// before detachment and expires on its own if the host is interrupted.
function watchInteractions(binding){
  const events=['pointerdown','keydown','input','change','paste','drop','compositionstart'];
  const controller=new AbortController();
  const stop=()=>controller.abort();
  const notify=event=>{
    const send=globalThis[binding];
    if(typeof send!=='function')return stop();
    // Only a hit-tested CareerDesk click is allowed during a write. A click
    // elsewhere is another writer even during focus, scrolling or upload.
    const outside=event.type==='pointerdown' &&
      !event.composedPath().some(node=>node?.hasAttribute?.('data-careerdesk-action'));
    send(outside?'outside':event.type);
  };
  // Events in an embedded form do not bubble to its parent. Observe the
  // same-origin documents the form tools can already reach, including frames
  // mounted during a model turn. Never read the fields or cross an origin.
  const observed=new WeakSet();
  function attach(doc){
    if(!doc?.defaultView || observed.has(doc) || controller.signal.aborted)return;
    observed.add(doc);
    const options={capture:true,signal:controller.signal};
    for(const type of events)doc.defaultView.addEventListener(type,notify,options);
    const child=frame=>{
      try{attach(frame.contentDocument);}catch{/* Cross-origin frame. */}
    };
    doc.addEventListener('load',event=>{
      if(event.target?.localName==='iframe')child(event.target);
    },options);
    for(const frame of doc.querySelectorAll('iframe'))child(frame);
    const inserted=new MutationObserver(changes=>{
      for(const change of changes)for(const node of change.addedNodes){
        if(node.nodeType!==1)continue;
        if(node.localName==='iframe')child(node);
        else for(const frame of node.querySelectorAll('iframe'))child(frame);
      }
    });
    inserted.observe(doc,{subtree:true,childList:true});
    controller.signal.addEventListener('abort',()=>inserted.disconnect(),{once:true});
  }
  attach(document);
  let expiry;
  const renew=()=>{clearTimeout(expiry);expiry=setTimeout(stop,15000);};
  globalThis[binding+'Renew']=renew;
  globalThis[binding+'Stop']=()=>{
    clearTimeout(expiry);stop();
    delete globalThis[binding+'Renew'];delete globalThis[binding+'Stop'];
  };
  renew();
  return true;
}

async function watchPage(host,page,url,signal,stop){
  const {watches}=host;
  const {frameTree:{frame}}=await page.cdp('Page.getFrameTree');
  const binding='careerdesk'+randomUUID().replaceAll('-','');
  const {executionContextId:contextId}=await page.cdp('Page.createIsolatedWorld',{frameId:frame.id,worldName:binding});
  const isolated=expression=>page.cdp('Runtime.evaluate',{contextId,expression,returnByValue:true});
  let writing=0,closed=false,checking=false,timer;
  const watch={
    stop,
    event(method,data){
      if(closed || signal.aborted)return;
      if(method==='Runtime.bindingCalled' && data.name===binding && data.executionContextId===contextId){
        if(!writing || ['outside','keydown','paste','drop','compositionstart'].includes(data.payload))stop('EXTERNAL_EDIT');
      }else if(method==='Inspector.detached' || method==='Inspector.targetCrashed')stop('CHROME_DETACHED');
      else if(method==='Page.frameNavigated' && !data.frame.parentId ||
          method==='Page.navigatedWithinDocument' && data.frameId===frame.id && data.url!==url ||
          method==='Runtime.executionContextDestroyed' && data.executionContextId===contextId ||
          method==='Runtime.executionContextsCleared')stop('PAGE_CHANGED');
    },
    async write(operation){
      signal.throwIfAborted();
      const state=await page.evaluate(expected=>{
        if(location.href!==expected)return 'PAGE_CHANGED';
        // This action is scoped to one application, never the global resume.
        const synced=[...document.querySelectorAll('input[type=checkbox]:checked,[role=checkbox][aria-checked=true]')]
          .some(el=>/同步更新(?:我的|在线)?简历/u.test(el.closest('label')?.innerText || el.getAttribute('aria-label') || ''));
        return synced?'ONLINE_RESUME_SYNC':'';
      },url);
      if(state)throw Error(state);
      signal.throwIfAborted();
      writing++;
      try{return await operation();}
      catch(error){
        if(error.message==='EXISTING_VALUE_REVIEW')stop('EXTERNAL_EDIT');
        throw error;
      }finally{writing--;}
    },
    async close(){
      closed=true;clearInterval(timer);
      watches.delete(page.sessionId);
      await bounded(isolated('globalThis.'+binding+'Stop?.()'),500).catch(()=>{});
      await bounded(page.cdp('Runtime.removeBinding',{name:binding}),500).catch(()=>{});
    },
  };
  watches.set(page.sessionId,watch);
  try{
    await page.cdp('Runtime.addBinding',{name:binding,executionContextId:contextId});
    const installed=await isolated('('+watchInteractions.toString()+')('+JSON.stringify(binding)+')');
    if(!installed.result?.value)throw Error('CHROME_WATCH_FAILED');
    timer=setInterval(async()=>{
      if(checking || closed || signal.aborted)return;
      checking=true;
      try{
        const state=await bounded(isolated('typeof globalThis.'+binding+'Renew==="function" && (globalThis.'+binding+'Renew(),true)'),2600);
        if(!closed && !state.result?.value)stop('CHROME_WATCH_FAILED');
      }catch{if(!closed)stop('CHROME_DISCONNECTED');}
      finally{checking=false;}
    },2000);
    return watch;
  }catch(error){await watch.close();throw error;}
}

export async function bindExisting(url,{pinned,signal,stop}){
  signal.throwIfAborted();
  const address=new URL(url);
  if(address.protocol!=='https:' || address.username || address.password)throw Error('INVALID_URL');
  const slot=acquire(signal);
  let host,page,unlock,watch,releasing;
  const release=()=>releasing??=detach();
  async function detach(){
    signal.removeEventListener('abort',release);
    try{
      if(watch)await watch.close();
      if(page)await bounded(host.cdp.send('Target.detachFromTarget',{sessionId:page.sessionId})).catch(()=>{});
    }finally{
      slot.release();
      if(unlock)await unlock();
    }
  }
  try{
    host=await slot.ready;
    const targetId=await locate(host.cdp,url,pinned);
    signal.throwIfAborted();
    unlock=await reserveWriter('shared-target:'+targetId,'TAB_IN_USE');
    signal.throwIfAborted();
    page=await bounded(Page.attach(host.cdp,targetId),5000);
    signal.throwIfAborted();
    page.sharedTab=true;
    if((await page.info()).url!==url)throw Error('PAGE_CHANGED');
    watch=await watchPage(host,page,url,signal,stop);
    signal.throwIfAborted();
    // Never enable Fetch interception, create a new tab or focus a window on
    // the user's browser. Steps needing network interception require review.
    const engine=await makeEngine({
      endpoint:host.endpoint,
      protectEntry:async()=>{throw Error('MAIN_NAVIGATION_REVIEW');},
      write:watch.write,
    },page);
    engine.sharedTab=true;
    signal.throwIfAborted();
    signal.addEventListener('abort',release,{once:true});
    for(const key of ['act','actPicker','dismissPicker','enterEmptyText','clearSearch','scroll']){
      const act=engine[key];
      engine[key]=(...args)=>watch.write(()=>act(...args));
    }
    return {targetId,engine,release};
  }catch(error){
    await release();
    if(signal.aborted)throw signal.reason;
    if(/^CDP|WebSocket|connection (?:failed|closed)/i.test(error.message))throw Error('CHROME_DISCONNECTED');
    throw error;
  }
}
