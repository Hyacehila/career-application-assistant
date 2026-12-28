import { randomUUID } from 'node:crypto';

// A fixed, non-visual reader. It is evaluated in a per-tab isolated JS world,
// with actual node references rather than selectors supplied by a model.
// Only the synthetic CLI comparison calls this function in a normal world.
export function formDOM(request,...known){
  if(location.href!==request.url)return {code:'PAGE_CHANGED'};
  const memory=globalThis.__careerDeskFormTools??={ids:new WeakMap(),next:0};
  const ref=node=>{
    if(!memory.ids.has(node))memory.ids.set(node,'r'+(++memory.next));
    return memory.ids.get(node);
  };
  if(request.action==='index')return known.map(ref);
  const norm=value=>String(value??'').replace(/\s+/gu,' ').trim();
  const plain=node=>norm(node?.innerText || node?.textContent);
  const visible=node=>Boolean(node?.isConnected && node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) &&
    !node.closest('[hidden],[inert],[aria-hidden=true]') && node.getClientRects().length);
  const enabled=node=>visible(node) && !node.matches(':disabled,[disabled],[readonly]') &&
    !node.closest('[aria-disabled=true],[aria-readonly=true],[inert],[class~=disabled i],[class*="-disabled" i],a[href]') &&
    node.ownerDocument.defaultView.getComputedStyle(node).pointerEvents!=='none';
  const danger=/提交|确认|投递|发送|完成申请|报名|删除|移除|撤销|付款|支付|同意|授权|承诺|声明|协议|隐私|调查|验证码|登录|密码|绑定|注册|订阅|下一步|预览|分享|下载|跳转|退出|保存|重置|营销|推送|共享|人才[库池]|submit|confirm|apply now|send|finali[sz]e|finish|delete|remove|\bpay\b|agree|consent|privacy|background check|verification|sign in|log in|password|subscribe|next step|preview|checkout|download|reset|marketing|\bsave\b/iu;
  const safeClick=node=>enabled(node) && !node.closest('a,[formaction],[download],input[type=submit],input[type=image],button:not([type=button])') &&
    !node.querySelector('a[href],button,input,textarea,select,[contenteditable=true]') &&
    !danger.test([plain(node),node.title,node.getAttribute('aria-label')].join(' '));
  const byIds=(el,key)=>norm((el.getAttribute(key)||'').split(/\s+/u).filter(Boolean)
    .map(id=>plain(el.getRootNode().getElementById(id))).join(' '));
  const title=node=>norm(node?.getAttribute('aria-label') || plain(node?.querySelector(':scope > legend,:scope > h1,:scope > h2,:scope > h3,:scope > h4,:scope > [role=heading]')));
  const fieldSelector='input:not([type=hidden],[type=button],[type=submit],[type=image],[type=reset]),textarea,select,[contenteditable=true],[contenteditable=plaintext-only],[role=combobox],[role=textbox],[aria-haspopup=listbox]';
  const items='[role=option],[role=menuitemradio],[role=treeitem],[data-value],[data-option],li';
  const link=el=>{
    const id=['aria-controls','aria-owns','data-controls','data-target','popovertarget'].map(name=>el.getAttribute(name)).find(Boolean);
    if(!id || /\s/u.test(id))return;
    return el.getRootNode().getElementById(id.replace(/^#/u,''));
  };
  function describe(el){
    const region=el.closest('fieldset,section,article,[role=region],[role=group],[role=tabpanel],[role=dialog],dialog');
    const heading=title(region);
    const labels=[...(el.labels||[])].map(label=>norm([...label.childNodes].filter(node=>node.nodeType===3).map(n=>n.textContent).join(' '))||plain(label));
    const explicit=norm(el.getAttribute('aria-label') || byIds(el,'aria-labelledby') || labels.join(' '));
    let caption='';
    if(!explicit){
      for(let parent=el.parentElement,i=0;parent && i<6;parent=parent.parentElement,i++){
        if(parent.querySelectorAll(fieldSelector).length>1)break;
        caption=plain(parent.querySelector(':scope > label,:scope > legend,:scope > dt,:scope > [data-label],:scope > [class*=caption i],:scope > [class*=label i]'));
        if(caption)break;
      }
    }
    const name=explicit || caption || norm(el.placeholder || el.title);
    const hint=byIds(el,'aria-describedby') || plain(el.parentElement?.querySelector(':scope > small,:scope > [role=note],:scope > [class*=hint i]'));
    const warning=norm([hint,el.title,heading,el.closest('dialog,[role=dialog]')?.getAttribute('aria-label')].join(' '));
    const required=Boolean(el.required || el.matches('[aria-required=true]') ||
      [name,el.placeholder].some(value=>/^[*＊✱](?![*＊✱])|(?<![*＊✱])[*＊✱]$/u.test(value?.trim()||'')));
    const context=[warning,name,labels.join(' ')].join(' ');
    // "Share a portfolio URL" is a text question. A Share button, link or
    // permission remains ineligible even when its label looks like a fact.
    const editable=el.matches('input[type=url],input[type=text],input:not([type]),textarea');
    return {ref:ref(el),name:name.replace(/^[＊*✱\s]+|[:：＊*✱\s]+$/gu,'').slice(0,130),heading:heading.slice(0,90),
      required,warning:warning.slice(0,200),hasHint:Boolean(hint),
      unsafe:danger.test(editable?context.replaceAll('分享',''):context) || name.length>130,
      invalid:Boolean(el.matches('[aria-invalid=true]') || el.willValidate && !el.validity.valid),
      tag:el.tagName,type:el.isContentEditable?'textarea':el.type||'',scope:ref(el.getRootNode())};
  }
  const targets=[],nodes=new Map(),blocked=[];
  let visited=0,login=false,truncated=false,revealed=false;
  const register=(el,field,extra={})=>{
    if(targets.length>=500){truncated=true;return;}
    targets.push(field);nodes.set(field.ref,{el,field,...extra});
  };
  function walk(root,depth,insideFrame=false){
    if(depth>12){truncated=true;return;}
    const doc=root.ownerDocument || root;
    const walker=doc.createTreeWalker(root,1);
    for(let el=walker.nextNode();el;el=walker.nextNode()){
      if(++visited>25000){truncated=true;return;}
      if(request.panel && memory.ids.get(el)===request.panel && visible(el) &&
        (el.localName!=='details' || el.open))revealed=true;
      if(el.localName==='iframe' && visible(el)){
        const frame=el.contentDocument;
        if(frame?.documentElement)walk(frame,depth+1,true);
        else if(/申请|简历|应聘|报名|application|candidate|resume|form/iu.test([el.title,el.name,el.getAttribute('aria-label')].join(' ')))
          blocked.push('FRAME_REVIEW');
        continue;
      }
      if(el.shadowRoot && visible(el))walk(el.shadowRoot,depth+1,insideFrame);
      if(!el.matches(fieldSelector+',summary,[role=tab],[aria-controls],[aria-owns],[data-controls],[data-target],[popovertarget]') || !visible(el))continue;
      if(el.matches('input[type=password],input[autocomplete~="one-time-code" i],input[autocomplete~="current-password" i]') ||
        el.matches('input') && /验证码|verification code|one[- ]time code/iu.test([el.placeholder,el.getAttribute('aria-label')].join(' '))){
        login=true;continue;
      }
      const panel=el.matches('details > summary')?el.parentElement:link(el);
      const linked=panel && panel!==el && !el.contains(panel);
      const picker=!panel && el.matches('[aria-controls][aria-haspopup=listbox],[aria-controls][role=combobox]') ||
        linked && (panel.matches('[role=listbox],[role=tree],[role=menu]') ||
        el.matches('[role=combobox],[aria-haspopup=listbox],[aria-haspopup=tree]') || panel.querySelector(items) && !panel.querySelector(fieldSelector));
      if(!enabled(el) && !(picker && el.readOnly && !el.matches(':disabled,[disabled]') && !el.closest('a,[aria-disabled=true],[inert]')))continue;
      const base={...describe(el),insideFrame,shadow:Boolean(root.host)};
      if(!picker && linked && (el.matches('button[type=button],[role=tab],[role=button],summary,[tabindex]'))){
        const closed=el.matches('summary')?!panel.open:!visible(panel);
        if(!closed || !safeClick(el) || base.unsafe || danger.test(title(panel)) ||
          !panel.querySelector(fieldSelector+',iframe,[aria-controls],[data-target]') &&
          !panel.matches('[role=group],[role=tabpanel]') && !panel.shadowRoot)continue;
        const name=base.name || plain(el).slice(0,100);
        if(name)register(el,{...base,name,kind:'section',panel:ref(panel),required:false,invalid:false},{panel});
        continue;
      }
      if(!el.matches(fieldSelector) && !picker)continue;
      if(el.closest('[role=listbox],[role=menu],[role=tree]') && el.tagName!=='SELECT')continue;
      const text=norm(el.value ?? (el.isContentEditable?el.innerText:el.getAttribute('aria-valuetext')));
      if(picker){
        const open=visible(panel);
        const options=open?[...panel.querySelectorAll(items)].filter(node=>!node.querySelector(items) &&
          safeClick(node) && plain(node) && plain(node).length<=100):[];
        const trigger=norm(el.getAttribute('aria-valuetext') || (el.tagName==='INPUT'?el.value:plain(el)));
        const value=/^(?:请(?:选择|搜索)|请选择|选择|select\b|choose\b|pick\b)/iu.test(trigger)?'':trigger;
        const search=open && panel.querySelector('input[type=search],input[role=searchbox],input[aria-autocomplete=list]');
        const scroller=open && [panel,...panel.querySelectorAll('[role=listbox],ul,[class*=scroll i]')]
          .find(node=>node.scrollHeight>node.clientHeight+4 && node.clientHeight && node.scrollTop+node.clientHeight<node.scrollHeight-3);
        register(el,{...base,kind:'popup',panel:panel?ref(panel):null,open,value,options:options.map(plain),
          choiceRefs:options.map(ref),canSearch:Boolean(search && enabled(search) && !search.value),
          canScroll:Boolean(scroller),offset:scroller?.scrollTop || 0,
          unsafe:base.unsafe || danger.test(title(panel)) || (el.tagName!=='INPUT' && !safeClick(el))},
          {panel,options,search,scroller});
      }else if(el.tagName==='SELECT'){
        const options=[...el.options].filter(o=>o.value && !o.hidden && !o.disabled && !o.closest('optgroup[disabled],optgroup[hidden]'));
        register(el,{...base,kind:'select',unsafe:base.unsafe || options.some(o=>danger.test(o.text)),
          value:el.value?el.selectedOptions[0]?.text:'',options:options.map(o=>o.text),
          choiceRefs:options.map(ref),multiple:el.multiple,selected:[...el.selectedOptions].filter(o=>o.value).map(o=>o.text)},{options});
      }else if(['radio','checkbox'].includes(el.type)){
        const group=el.closest('fieldset,[role=radiogroup],[role=group]');
        const label=title(group) || (group && byIds(group,'aria-labelledby'));
        const options=group?[...group.querySelectorAll('input[type='+el.type+']')].filter(enabled):[];
        if(group && label && options.length && options.every(item=>
          item.closest('fieldset,[role=radiogroup],[role=group]')===group && (item.name===el.name || el.type==='checkbox'))){
          if(el!==options[0])continue;
          const names=options.map(option=>describe(option).name);
          const selected=names.filter((_,i)=>options[i].checked);
          register(el,{...base,name:label,kind:'group',value:selected[0]||'',selected,multiple:el.type==='checkbox',
            required:options.some(item=>item.required) || group.matches('[aria-required=true]'),choiceRefs:options.map(ref),
            options:names,unsafe:options.some(item=>describe(item).unsafe) || danger.test(label) || Boolean(group.querySelector('a[href]'))},{options});
        }else register(el,{...base,kind:'unsupported',value:el.checked?'checked':''});
      }else{
        const editable=el.isContentEditable || ['text','url','email','tel','number','date','month','textarea'].includes(el.type);
        const standalone=el.matches('[role=combobox],[aria-haspopup]') || el.hasAttribute('list');
        register(el,{...base,kind:editable && !standalone?'text':'unsupported',value:el.type==='file'?'':text,
          maxLength:el.maxLength>=0?el.maxLength:undefined});
      }
    }
  }
  walk(document,0);
  if(login)return {code:'LOGIN_REQUIRED',targets:[]};
  if(request.action==='scan')return {targets,blocked,truncated,revealed};
  const target=nodes.get(request.expected?.ref);
  // JSON object member order is immaterial. The CLI serializes object keys
  // alphabetically, whereas CDP preserves insertion order. Arrays stay ordered.
  if(!target || [...new Set([...Object.keys(target.field),...Object.keys(request.expected)])].some(
    key=>JSON.stringify(target.field[key])!==JSON.stringify(request.expected[key])))return {code:'STALE_CONTROL'};
  const {el,field,panel,options,search,scroller}=target;
  const {action,value}=request;
  if(action==='inspect'){
    const near=el.parentElement;
    const hints=[byIds(el,'aria-describedby'),el.placeholder,el.title,field.heading];
    if(near)for(const node of near.querySelectorAll(':scope > label,:scope > small,:scope > legend,:scope > dt,:scope > [role=note],:scope > p')){
      if(!node.querySelector(fieldSelector) && visible(node))hints.push(plain(node));
    }
    return {code:'INSPECTED',hints:[...new Set(hints.filter(Boolean))].slice(0,6).map(text=>text.slice(0,120))};
  }
  if(field.unsafe || !el.isConnected || !field.name)return {code:'NOT_ALLOWED'};
  const fire=(node,type)=>node.dispatchEvent(new node.ownerDocument.defaultView.Event(type,{bubbles:true,composed:true}));
  function write(node){
    if(!value || !enabled(node) || node.value || node.isContentEditable && plain(node) || node.maxLength>=0 && value.length>node.maxLength)return false;
    if(node.isContentEditable)node.textContent=value;
    else Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node),'value').set.call(node,value);
    fire(node,'input');fire(node,'change');node.blur();
    return true;
  }
  if(action==='reveal' && field.kind==='section' && panel && safeClick(el))el.click();
  else if(action==='open' && field.kind==='popup' && !field.open && !field.value)el.click();
  else if(action==='scroll' && field.canScroll && scroller)scroller.scrollBy(0,Math.max(32,scroller.clientHeight*.8));
  else if(action==='search' && field.canSearch && search && write(search)){}
  else if(action==='fill' && field.kind==='text' && !field.value && write(el)){}
  else if(action==='choose' && options && (!field.value || field.multiple)){
    const matches=options.filter((_,i)=>field.options[i]===value);
    if(matches.length!==1 || !value || field.selected?.includes(value))return {code:'OPTION_AMBIGUOUS'};
    const [option]=matches;
    if(field.kind==='select'){
      option.selected=true;
      fire(el,'input');fire(el,'change');
    }else if(field.kind==='group' && enabled(option) && !option.checked)option.click();
    else if(field.kind==='popup' && safeClick(option))option.click();
    else return {code:'NOT_ALLOWED'};
  }else return {code:'NOT_ALLOWED'};
  return {code:'DISPATCHED'};
}

export function formBrowser(host,page){
  const worldName='CareerDesk-'+randomUUID();
  return {
    endpoint:host.endpoint,targetId:page.targetId,
    async connect(url,controls,signal){
      const {frameTree}=await page.cdp('Page.getFrameTree');
      const {executionContextId}=await page.cdp('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName});
      const group='form-'+randomUUID();
      async function invoke(request,signal,refs=[]){
        signal.throwIfAborted();
        const result=await page.cdp('Runtime.callFunctionOn',{
          executionContextId,functionDeclaration:formDOM.toString(),returnByValue:true,
          arguments:[{value:{...request,url}},...refs],
        });
        if(result.exceptionDetails || !result.result.value)throw Error('CONTROL_REVIEW');
        if(result.result.value.code==='PAGE_CHANGED')throw Error('PAGE_CHANGED');
        return result.result.value;
      }
      const primary=new Map();
      try{
        for(let i=0;i<controls.length;i+=64){
          const nodes=controls.slice(i,i+64);
          const refs=await Promise.all(nodes.map(async control=>{
            const {object}=await page.cdp('DOM.resolveNode',{backendNodeId:control.id,executionContextId,objectGroup:group});
            return {objectId:object.objectId};
          }));
          const ids=await invoke({action:'index'},signal,refs);
          ids.forEach((id,index)=>primary.set(id,nodes[index]));
        }
      }finally{await page.cdp('Runtime.releaseObjectGroup',{objectGroup:group}).catch(()=>{});}
      return {primary,async perform(request,toolSignal){
        const protect=request.action==='reveal' || request.action==='open';
        const release=protect?await host.protectEntry(page,{inDocument:true}):undefined;
        const perform=()=>invoke(request,toolSignal);
        try{return host.write && request.action!=='scan'?await host.write(perform):await perform();}
        finally{if(release)await release();}
      }};
    },
  };
}
