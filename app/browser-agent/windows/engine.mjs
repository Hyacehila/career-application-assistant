import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { basename, extname, isAbsolute } from 'node:path';
import { stat } from 'node:fs/promises';
import { attachmentInfo } from './attachments.mjs';
import { foreignContext } from './personal-fields.mjs';
import { asksRank, matchingChoices, selections } from './choices.mjs';
import { asksEducationLevel } from './education.mjs';
import { dateSide, experienceHeadings } from './experiences.mjs';
import { linkedFormStep, isFormStepVisible, nextStepLabel } from './step-flow.mjs';
import { calendarDate, calendarDirection, calendarMonth, calendarDay, readCalendar } from './date-calendar.mjs';
import { readPicker, pickerTags, waitingForRows } from './picker.mjs';
import { renderBackgroundPage } from './chrome.mjs';
import { jobIdentity, readJobHeader, sameJob } from './entry.mjs';
import { formBrowser } from './form-dom.mjs';
const inputRoles=new Set(['textbox','searchbox','combobox','spinbutton','checkbox','radio','Date','DateTime','InputTime','button','link','option','tab','DisclosureTriangle','listbox','switch','menuitem','gridcell']);
const staleDom=error=>/Could not find node with given id|No node with given id|Cannot find context with specified id|Execution context was destroyed|Could not find object with given id/iu.test(error.message);
const forbid=/提交|完成投递|发送简历|一键申请|一鍵申請|立即申请|确认发送|确认报名|申请即投递|background check|privacy|terms of service|marketing consent|确认投递|确认申请|投递简历|发送申请|完成申请|最终确认|立即投递|一键投递|submit|apply now|confirm|finish application|背景调查|隐私政策|同意协议|验证码|密码|sign in|log in|删除|撤回|账号绑定/iu;
const editor=/编辑|修改|展开|收起|添加|新增|填写|选择|edit|expand|add |select|start application|申请职位|保存草稿|暂存草稿|save (?:as )?draft/iu;

// Compare the live DOM semantics to what the model saw before it chose an action.
// Keep this tuple local because it may contain label text from the application.
function controlIdentity(element){
  const fromIds=attribute=>(element.getAttribute(attribute)||'').split(/\s+/u)
    .map(id=>document.getElementById(id)?.innerText||'').join(' ');
  const authentication=element.matches('input[type=password],input[autocomplete~="one-time-code" i],input[autocomplete~="current-password" i],input[autocomplete~="new-password" i]');
  let checkContext,checkHasLink=false;
  if(element.matches('input[type=checkbox],input[type=radio],[role=checkbox],[role=radio]')){
    const label=element.closest('label') || element.labels?.[0] || element;
    const row=label.parentElement;
    // A statement can have additional conditions outside its label. Keep this
    // context in the identity so a late change also invalidates a pending click.
    const dedicated=row && !row.matches('form,main,body') &&
      [...row.querySelectorAll('input,textarea,select,[role=checkbox],[role=radio]')].every(node=>node===element);
    const context=dedicated?row:label;
    const adjacent=label.nextElementSibling;
    const note=!dedicated && adjacent?.matches('a,small,p,[role=link],span') &&
      !adjacent.querySelector('input,textarea,select,[role=checkbox],[role=radio]')?adjacent:null;
    const parts=[context,note].filter(Boolean);
    checkContext=parts.map(node=>node.innerText?.trim()).filter(Boolean).join(' ');
    checkHasLink=parts.some(node=>node.matches('a,[role=link]') || node.querySelector('a,button,[role=link],[role=button]'));
  }
  return [
    element.tagName,element.type||'',element.getAttribute('role'),element.getAttribute('aria-label'),
    fromIds('aria-labelledby'),fromIds('aria-describedby'),element.title||'',element.placeholder||'',
    [...(element.labels||[])].map(label=>label.innerText),
    element.matches('select,textarea,[contenteditable]')?'':element.innerText,
    element.closest('a[href]')?.href,element.getAttribute('formaction'),element.form?.action,
    element.getAttribute('aria-controls'),element.getAttribute('aria-expanded'),
    element.getAttribute('min'),element.getAttribute('max'),element.getAttribute('step'),element.getAttribute('pattern'),
    element.getAttribute('inputmode'),authentication?null:element.getAttribute('value'),
    element.getAttribute('data-date'),element.querySelector('time[datetime]')?.getAttribute('datetime'),
    element.getAttribute('aria-owns'),element.autocomplete,element.getAttribute('maxlength'),{authentication,checkContext,checkHasLink},
  ];
}

function requiredMarker(label){
  if(!label?.checkVisibility())return false;
  const text=label.innerText?.trim()||'';
  if(/^[*＊✱]|[*＊✱]$/u.test(text))return true;
  const pseudoStar=node=>['::before','::after'].some(pseudo=>{
    const content=getComputedStyle(node,pseudo).content.replace(/^["']|["']$/gu,'').trim();
    return /^[*＊✱]$/u.test(content);
  });
  return pseudoStar(label) || [...label.querySelectorAll('span,i,b,em,small,div')].some(node=>
    !node.innerText?.trim() && node.checkVisibility() && pseudoStar(node));
}

// Collect labels only, never the values of the neighbouring inputs. Include
// the section in the live identity so a recycled row invalidates an old plan.
function fieldSection(element){
  const headings='legend,h1,h2,h3,h4,h5,h6,[role=heading],[class*=section-title i],[class*=sectionTitle i]';
  const titles=[];
  const add=text=>{
    const short=text?.trim().replace(/\s+/gu,' ');
    if(short && short.length<=90 && !titles.includes(short))titles.push(short);
  };
  for(let row=element;row && !row.matches('body,html,main');row=row.parentElement){
    if(row!==element && row.matches('section,article,fieldset,form,[role=group],[role=region]')){
      add(row.getAttribute('aria-label'));
      for(const id of (row.getAttribute('aria-labelledby')||'').split(/\s+/u)){
        const label=id && row.getRootNode().getElementById(id);
        if(label && !label.querySelector('input,textarea,select,[contenteditable]'))add(label.innerText);
      }
    }
    let found=false;
    for(let node=row.previousElementSibling;node;node=node.previousElementSibling){
      if(node.matches(headings) && node.checkVisibility() && !node.querySelector('input,select,textarea')){
        add(node.innerText);found=true;break;
      }
      // A group can have a short plain title before several input rows.
      if(!titles.length && node.matches('div,strong,b') && !node.children.length && node.checkVisibility() &&
        /^[\p{L}\s（）() /·-]{2,24}$/u.test(node.innerText.trim()))add(node.innerText);
    }
    if(row.matches('form') || found && titles.length>=2 || titles.length>=3)break;
  }
  return titles;
}

function fieldCaption(element,selectedText,marked,section){
  if(!element.matches('input:not([type=button],[type=submit],[type=file]),textarea,select,[role=combobox],[contenteditable=true],[contenteditable=plaintext-only],button[aria-haspopup],[tabindex][aria-controls],[tabindex][aria-owns]'))return;
  const labelsFor=el=>{
    const ids=(el.getAttribute('aria-labelledby')||'').split(/\s+/u).filter(Boolean);
    return [...(el.labels||[]),...ids.map(id=>el.getRootNode().getElementById(id)).filter(Boolean)];
  };
  const caption=node=>{
    if(!node.querySelector('input,select,textarea,button,[role=combobox],[contenteditable]'))return node.textContent.trim();
    const copy=node.cloneNode(true);
    copy.querySelectorAll('input,select,textarea,button,[role=combobox],[contenteditable]').forEach(child=>child.remove());
    return copy.textContent.trim();
  };
  const associated=labelsFor(element);
  const names=associated.map(caption).filter(Boolean);
  // Some forms put both the caption and the only required mark inside the
  // placeholder. Keep this in the identity so a later change invalidates a write.
  const stars=value=>/^[*＊✱](?![*＊✱])|(?<![*＊✱])[*＊✱]$/u.test(value?.trim()||'');
  const placeholder=element.placeholder?.trim() || '';
  const masked=/[*＊✱]{2}/u.test(placeholder);
  const labelled=associated.some(marked) || stars(element.getAttribute('aria-label'));
  let required=labelled || !masked && stars(placeholder);
  let text='',dialCode,dialCodeControl=false,pairedName=false,nameGroup,countryHint=false;
  const candidates='input:not([type=hidden],[type=file],[type=button],[type=submit]),textarea,select,[role=combobox],[contenteditable=true],[contenteditable=plaintext-only]';
  const optionRegion='[role=listbox],[role=option],[role=menu],[role=menuitem],[class*=dropdown i],[class*=option i]';
  const prompt=el=>{
    const title=el.getAttribute('aria-label') || (el===element?names:labelsFor(el).map(caption)).join(' ');
    return (title || el.placeholder || '').trim()
      .replace(/^[*＊✱\s]+|[*＊✱:：\s]+$/gu,'').replace(/^(?:请填写|请输入)\s*/u,'').slice(0,64);
  };
  const own=prompt(element);
  const contextual=['text','email','tel','url','select-one'].includes(element.type) && !element.matches('[autocomplete~="one-time-code" i]');
  const titles=contextual?section(element):[];
  let neighbours=[];
  for(let parent=element.parentElement;parent;parent=parent.parentElement){
    if(parent.matches('main,body'))break;
    const peers=[...parent.querySelectorAll(candidates)].filter(node=>node!==element && node.checkVisibility());
    if(peers.length && contextual){
      const row=peers.filter(el=>element.form===el.form && !el.matches(':disabled,[readonly]') &&
        !el.closest('[inert],[aria-disabled=true]') && el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}));
      neighbours=row.slice(0,8).map(prompt).filter(Boolean);
      // A group can also contain a phone or e-mail. Pair only one
      // complementary name in the same section of this form.
      if(element.type==='text' && /^(?:姓|姓氏|名|名字)$/u.test(own)){
        const parts=row.filter(el=>el.type==='text' && /^(?:姓|姓氏|名|名字)$/u.test(prompt(el)) &&
          JSON.stringify(section(el))===JSON.stringify(titles));
        pairedName=parts.length===1 && parts[0]!==element && own[0]!==prompt(parts[0])[0];
        if(pairedName){
          const inputs=[...(element.form?.elements || element.getRootNode().querySelectorAll('input'))];
          nameGroup=[inputs.indexOf(element),inputs.indexOf(parts[0])].sort((a,b)=>a-b).join('/');
        }
      }
      if(!text && !names.length && !element.getAttribute('aria-label') && !element.title &&
        element.type==='select-one' && row.some(el=>/^(?:邮政编码|邮编)$/u.test(prompt(el))) &&
        row.filter(el=>el.tagName==='SELECT').length===0){
        // This is only a candidate. The model checks the actual option
        // labels, adjacent questions and ownership before it can be used.
        countryHint=true;text='国家 / 地区';
      }
    }
    if(parent.matches('form'))break;
    // A dial code and its local phone input can share a mandatory caption.
    if(peers.length){
      const [code]=peers;
      if(peers.length!==1)break;
      const subscriber=el=>el.matches('input:not([readonly])') &&
        (el.type==='tel' || /手机|电话|mobile|phone|tel-national/iu.test([el.placeholder,el.getAttribute('aria-label'),el.autocomplete].join(' ')));
      const prefix=el=>{
        const label=[el.placeholder,el.getAttribute('aria-label'),el.autocomplete,el.selectedOptions?.[0]?.text,
          el.value,el.parentElement?.querySelectorAll(candidates).length===1?el.parentElement.innerText:''].join(' ').normalize('NFKC');
        const found=[...new Set([...label.matchAll(/\+\s*([1-9]\d{0,3})\b/gu)].map(m=>'+'+m[1]))];
        return found.length===1?found[0]:found.length || /区号|国家码|dial code|country code|tel-country-code/iu.test(label)?'unknown':'';
      };
      if(subscriber(code) && prefix(element)){dialCodeControl=true;break;}
      if(!subscriber(element) || !prefix(code))break;
      dialCode=prefix(code);
    }
    const labels=[...parent.querySelectorAll('label,[class*=label i],[class*=title i],[class*=caption i],[class*=required i]')].filter(node=>{
      const menu=node.closest(optionRegion);
      return (!menu || menu.contains(element)) && !node.contains(element) && !element.contains(node) && node.checkVisibility() &&
        !(selectedText && node.parentElement===element.parentElement && node.innerText.trim()===selectedText) &&
        !node.querySelector('input,textarea,select,button,a,[role=combobox]');
    });
    required ||=labels.some(label=>!label.innerText.trim() && marked(label)) ||
      [...parent.children].some(node=>node!==element && !node.contains(element) &&
        /^[*＊✱]$/u.test(node.innerText?.trim()) && node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}));
    const captions=[...new Set(labels.map(label=>label.innerText.trim()).filter(text=>
      /^[*＊✱\s]*[\p{L}][\p{L}\p{M}\p{N} ()（）\s*＊✱:：/、,，?？-]{0,79}$/u.test(text)))];
    if(captions.length>1)break;
    if(captions.length===1){
      if(text && text!==captions[0])break;
      text=captions[0];
      required ||=labels.some(label=>label.innerText.trim()===text && marked(label));
    }
  }
  return {text,required,names,dialCode,dialCodeControl,pairedName,nameGroup,countryHint,titles,neighbours,masked,
    mandatory:element.required || element.getAttribute('aria-required')==='true'};
}

function popupSignal(element){
  if(element.matches('div[tabindex],span[tabindex]') && !element.matches('[role],[contenteditable]') &&
    !element.closest('a,button') && !element.querySelector('a,button,input,select,textarea,[role=button]') &&
    (element.hasAttribute('aria-controls') || element.hasAttribute('aria-owns')) &&
    element.hasAttribute('aria-expanded') && /select|picker|cascader|combobox/iu.test(element.className))return true;
  if(element.matches('button[type=button],[role=button],div[role=combobox],span[role=combobox]') &&
    !element.closest('a[href]') && !element.querySelector('input,select,textarea') &&
    (element.matches('[role=combobox],[aria-haspopup=listbox],[aria-haspopup=grid],[aria-haspopup=tree]') ||
      element.getAttribute('aria-haspopup')==='dialog' && element.hasAttribute('aria-controls')))return true;
  if(!element.matches('input:not([type]),input[type=text]'))return false;
  const group=element.parentElement;
  if(!group)return false;
  if(element.matches('[role=combobox],[aria-haspopup=listbox],[aria-haspopup=menu],[aria-haspopup=grid],[aria-haspopup=tree]') ||
    (element.readOnly && (element.hasAttribute('aria-controls') || element.closest('[class*=date-picker i],[class*=datepicker i],[class*=cascader i]'))) ||
    group.matches('[role=combobox],[aria-haspopup=listbox],[aria-haspopup=grid]'))return true;
  const within=group.parentElement;
  if(!within || within.querySelectorAll('input:not([type=hidden]),textarea,select').length!==1)return false;
  if(element.readOnly && /dropdown|popover|popup/iu.test(within.className) &&
    group.querySelector('[class*=picker i],[class*=calendar i]') &&
    (/生日|出生|日期|年月|date|birthday/iu.test([element.placeholder,element.getAttribute('aria-label')].join(' ')) ||
     /^\d{4}[-./年]\d{1,2}月?\s*\(\s*\d{1,3}\s*岁\s*\)$/u.test(element.value.normalize('NFKC').trim())))return true;
  return /select|picker|combobox/i.test([...group.classList].join(' ')) &&
    /dropdown|popover|popup/i.test([...within.classList].join(' '));
}

function repeatContext(element,headings){
  const inputs='input:not([type=hidden],[type=button],[type=submit]),textarea,select';
  const title='summary,legend,h2,h3,h4,[role=heading],[class*=title i],[class*=heading i],[class*=header i]';
  const remove=/^(?:删除|移除|remove|delete)/iu;
  const isAdd=node=>node.matches('button,[role=button]') &&
    /^(?:添加|新增|add\b)/iu.test(node.innerText?.trim().replace(/^[^\p{L}\p{N}]+/u,'')||'');
  for(let region=element.parentElement;region;region=region.parentElement){
    if(region.matches('main,body'))break;
    const children=[...region.children];
    const header=children.find(child=>child.matches(title));
    if(!header)continue;
    const captions=[header,...header.querySelectorAll('span,div')].flatMap(node=>node.innerText?.trim().split(/\r?\n/u) || []);
    captions.push(...[...header.childNodes].filter(node=>node.nodeType===3).map(node=>node.textContent.trim()));
    let heading=headings.find(label=>captions.some(text=>text.trim()===label));
    const unclassified=!heading;
    // Unknown headings are plausible record sections only with both a unique
    // add button and a visible record structure. Do not infer a category here.
    const addButtons=[...new Set([...header.querySelectorAll('button,[role=button]'),...children]
      .filter(node=>isAdd(node) && node.checkVisibility()))];
    if(unclassified){
      if(addButtons.length!==1 || header.querySelector(inputs))continue;
      const clone=header.cloneNode(true);
      clone.querySelectorAll('button,[role=button],a,[hidden],[aria-hidden=true]').forEach(node=>node.remove());
      heading=clone.textContent.trim().replace(/\s+/gu,' ');
      if(!/^[\p{L}][\p{L}\p{N}\p{M} .,&/、，?？()（）-]{1,59}$/u.test(heading))continue;
    }
    const rows=children.filter(child=>child!==header && child.checkVisibility() && child.querySelector(inputs) &&
      (child.matches('fieldset,[role=group]') || [...child.querySelectorAll('button,[role=button]')].some(button=>
        [button.innerText,button.getAttribute('aria-label'),button.title].some(name=>remove.test(name?.trim()||'')))));
    let groups=rows.length?rows:children.flatMap(child=>[...child.children].filter(node=>
      node.matches('fieldset:has(legend),[role=group][aria-label]') && node.checkVisibility() && node.querySelector(inputs)));
    // Some sites render fixed cards without a fieldset or a remove button.
    // Require a single repeated structure, explicit matching field names and
    // a record identifier. Repeated date or address fragments are not rows.
    if(!groups.length && !unclassified){
      const blocks=parent=>[...parent.children].filter(node=>node!==header && node.checkVisibility() &&
        (node.matches(inputs) || node.querySelector(inputs)));
      let cards=blocks(region);
      if(cards.length===1)cards=blocks(cards[0]);
      if(cards.length>1 && cards.every(node=>node.matches('article,section,div,li,[role=listitem]'))){
        const shapes=cards.map(card=>[...card.querySelectorAll(inputs)].filter(control=>
          control.checkVisibility() && !control.matches('[type=radio],[type=checkbox]')).map(control=>{
          const label=control.labels?.length===1 && control.labels[0];
          const text=label && [...label.childNodes].filter(node=>node.nodeType===3).map(node=>node.textContent).join('');
          return (control.getAttribute('aria-label') || text || '').replace(/[\s*＊:：]/gu,'').toLowerCase();
        }));
        const identity=/^(?:学校|院校|就读院校|毕业院校|公司|企业|任职单位|实习单位|工作单位|单位|项目|活动|组织|社团|奖项|竞赛|比赛|证书|论文|school|university|employer|company|organization|project|certificate|award)(?:名称|name)?$/u;
        if(shapes[0].every(Boolean) && new Set(shapes[0]).size>=2 && shapes[0].some(name=>identity.test(name)) &&
          shapes.every(shape=>JSON.stringify(shape)===JSON.stringify(shapes[0])))groups=cards;
      }
    }
    if(unclassified && !groups.length)continue;
    const position=groups.findIndex(row=>row.contains(element))+1;
    const hasUnclassifiedRow=groups.length===0 && region.querySelector(inputs);
    const adding=addButtons.length===1 && addButtons[0]===element;
    const moveName=(element.getAttribute('aria-label') || element.title || element.innerText || '').trim();
    const moving=position && element.matches('button[type=button]') && !element.closest('a[href]') && !element.hasAttribute('formaction');
    const move=moving && /^(?:上移|上移一位|向上移动|move up)$/iu.test(moveName)?-1:
      moving && /^(?:下移|下移一位|向下移动|move down)$/iu.test(moveName)?1:0;
    const path=[];
    for(let node=region;node.parentElement && !node.matches('body');node=node.parentElement)
      path.unshift([...node.parentElement.children].indexOf(node));
    return {heading,position,rows:hasUnclassifiedRow?undefined:groups.length,adding,move,scope:path.join('.'),unclassified};
  }
}

function popupDisplay(element){
  if(element.value?.trim() || element.getAttribute('placeholder')?.trim())return '';
  const display=[...(element.parentElement?.children || [])].filter(node=>node!==element && node.matches('div,span,output') &&
    !node.matches('[class*=label i],[class*=caption i],[class*=title i],[class*=required i]') &&
    node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) && !node.querySelector('input,textarea,select,button,a,[role=option]'))
    .map(node=>node.innerText?.trim()).filter(Boolean);
  return display.length===1 && display[0].length<=80?display[0]:'';
}

function dateSegment(element,selectionFor,marked){
  const unit=control=>{
    // Native year/month selects often have no accessible name. An empty
    // first option remains a stable unit hint even after selection.
    const prompt=control.options?.[0];
    const units=new Set();
    for(const hint of [control.getAttribute('placeholder'),control.getAttribute('aria-label'),prompt?.value===''?prompt.text:'']){
      const label=String(hint||'').normalize('NFKC').trim().toLowerCase()
        .replace(/^(?:请选择|选择|please select |select )\s*/u,'').replace(/[ *.]+$/u,'');
      if(/^(?:年|年份|year|yyyy)$/u.test(label))units.add('year');
      if(/^(?:月|月份|month|mm)$/u.test(label))units.add('month');
    }
    if(units.size)return units.size===1?[...units][0]:'';
    const selected=selectionFor(control).normalize('NFKC');
    return /^\d{4}\s*年?$/u.test(selected)?'year':/^(?:0?[1-9]|1[0-2])\s*月?$/u.test(selected)?'month':'';
  };
  if(!element.matches('input,select') || !unit(element))return;
  const duration=/^(?:起止(?:时间|日期|年月)|(?:就读|在校|教育|工作|任职|实习|项目)(?:时间|日期|起止时间)|date range|period)$/iu;
  for(let group=element.parentElement;group && !group.matches('form,main,body');group=group.parentElement){
    const fields=[...group.querySelectorAll('input:not([type=hidden],[type=button],[type=submit]),select,textarea')];
    if(fields.length>4)break;
    if(fields.length===2 && fields.map(unit).join(',')==='year,month'){
      const labels=[...group.children].filter(child=>!child.matches('input,select,textarea') &&
        !child.querySelector('input,select,textarea,button,a') && child.checkVisibility() && child.innerText?.trim() &&
        !/^[./\-–—]$/u.test(child.innerText.trim()));
      const name=labels[0]?.innerText.trim().replace(/^[*＊✱\s]+|[*＊✱\s:：]+$/gu,'');
      if(labels.length===1 && !duration.test(name) &&
        /^(?:[\p{L}（）() /]{1,28}(?:时间|日期|年月|月份)|[\p{L} ]{1,28} date)$/iu.test(name))
        return {side:'single',label:name,unit:unit(element),required:marked(labels[0])};
    }
    if(fields.length!==4 || fields.map(unit).join(',')!=='year,month,year,month')continue;
    const caption=[...group.children].find(child=>!child.matches('input,select,textarea') && !child.querySelector('input,select,textarea') &&
      duration.test(child.innerText?.trim().replace(/^[*＊✱\s]+|[*＊✱\s:：]+$/gu,'')||''));
    if(caption)return {side:fields.indexOf(element)<2?'start':'end',unit:unit(element),required:marked(caption) ||
      [...group.children].some(child=>!child.innerText?.trim() && !child.querySelector('input,select,textarea') && marked(child))};
  }
}

function closedFormSection(element){
  const parent=element.parentElement;
  let panel;
  if(element.matches('summary') && parent?.matches('details:not([open])') && parent.querySelector(':scope > summary')===element)
    panel=parent;
  else if(element.matches('button[type=button][aria-expanded=false][aria-controls],[role=button][aria-expanded=false][aria-controls]')){
    const linked=element.ownerDocument.getElementById(element.getAttribute('aria-controls'));
    if(linked && !linked.contains(element) && !linked.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))panel=linked;
  }
  if(!panel || panel.matches('dialog,[role=dialog],[role=listbox],[role=grid],[role=menu]') ||
    panel.querySelector('input[type=password],input[autocomplete=one-time-code]'))return false;
  return Boolean(panel.querySelector('input:not([type=hidden],[type=submit],[type=button],[type=reset],[type=image],:disabled),select:not(:disabled),textarea:not(:disabled)'));
}

function choiceGroup(element,marked){
  if(!element.matches('input[type=radio],input[type=checkbox],[role=radio],[role=checkbox]'))return;
  const selector='fieldset,[role=group],[role=radiogroup],[class*=form-item i],[class*=formItem i],[class*=radio-group i],[class*=checkbox-group i]';
  const group=element.parentElement?.closest(selector);
  if(!group || group.querySelector('textarea,select,input:not([type=radio],[type=checkbox],[type=hidden])'))return;
  const id=group.getAttribute('aria-labelledby');
  const caption=id?element.ownerDocument.getElementById(id):group.querySelector(':scope > legend,:scope > [class*=label i],:scope > label:not(:has(input))');
  const label=group.getAttribute('aria-label') || caption?.innerText;
  const radioName=element.type==='radio' && element.name;
  if(radioName && [...group.querySelectorAll('input[type=radio]')].some(input=>input.name!==radioName))return;
  if(label?.trim() && !caption?.contains(element))return {label:label.trim().replace(/^[*＊✱\s]+|[*＊✱\s:：]+$/gu,''),
    required:group.getAttribute('aria-required')==='true' || marked(caption),
    position:[...element.ownerDocument.querySelectorAll(selector)].indexOf(group)};
}

// Many styled choices keep an invisible native input for form submission.
// Only its unique, visible HTML label is a safe click proxy.
function visibleChoiceLabel(element){
  if(!element.matches('input[type=checkbox],input[type=radio]') ||
    element.parentElement?.closest('[hidden]') ||
    element.closest('[inert],[aria-hidden=true],[aria-disabled=true],[role=checkbox],[role=radio]') ||
    element.matches(':disabled'))return;
  const box=element.getBoundingClientRect();
  if(box.width>2 && box.height>2 && element.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) &&
    getComputedStyle(element).pointerEvents!=='none')return;
  const labels=[...(element.labels||[])].filter(label=>label.control===element &&
    label.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) && label.innerText.trim() &&
    !label.closest('[hidden],[inert],[aria-disabled=true],[aria-hidden=true],a,button') && getComputedStyle(label).pointerEvents!=='none' &&
    !label.querySelector('a,button,select,textarea,[role=link],[role=button],[role=checkbox],[role=radio]') &&
    [...label.querySelectorAll('input')].every(input=>input===element));
  if(labels.length===1)return labels[0];
}

// Keep the actual terms in the local permission check. A short category
// is sufficient for the review list when the checkbox label itself is empty.
function privacyCaption(context){
  const text=context?.replace(/\s+/gu,'');
  if(!text)return;
  if(/个人信息/u.test(text) && /传输|转移|共享|提供/u.test(text)){
    if(/境外|跨境|大陆以外|大陆之外|国外/u.test(text))return '向境外传输个人信息';
    if(/境内|中国大陆|国内/u.test(text))return '境内传输个人信息';
    return '共享个人信息';
  }
  if(/敏感个人信息/u.test(text))return '处理敏感个人信息';
  if(/阅读|理解|知悉/u.test(text) && /隐私/u.test(text))return '阅读隐私声明';
}

function withControlIdentity(method){
  return {toString:()=> 'function(...args){const identity=('+controlIdentity.toString()+')(this);'+
    'const proxy=('+visibleChoiceLabel.toString()+')(this);identity.push(proxy?.innerText||null);'+
    'const calendarDay=('+calendarDay.toString()+');const calendarDate=('+calendarDate.toString()+');'+
    'const popup=('+popupSignal.toString()+');const display=('+popupDisplay.toString()+');const marked=('+requiredMarker.toString()+');'+
    'const selectionFor=element=>popup(element)?display(element):"";'+
    'const tags=popup(this) && !this.value && this.getAttribute("aria-expanded")!=="true"?('+pickerTags.toString()+')(this):[];'+
    'const selectedText=tags.length?tags.join("、"):selectionFor(this);'+
    'const readCaption=()=>('+fieldCaption.toString()+')(this,selectedText,marked,('+fieldSection.toString()+'));'+
    'identity.push(readCaption(),popup(this),'+
    '('+repeatContext.toString()+')(this,'+JSON.stringify(experienceHeadings)+'),('+dateSegment.toString()+')(this,selectionFor,marked),selectedText,('+closedFormSection.toString()+')(this),('+choiceGroup.toString()+')(this,marked),('+linkedFormStep.toString()+')(this,'+nextStepLabel.toString()+'));'+
    'return ('+method.toString()+').call(this,identity,proxy,...args,readCaption);}'};
}

export function isApplicationEntry(target){
  return /^(申请职位|申请该职位|申请此岗位|填写申请表|进入申请表|开始填写简历|start application|open application form)$/iu.test(target.name.trim());
}

// Keep a short-lived witness for an old receipt changing to "saving" and back
// between two accessibility snapshots. Never count an unchanged success label.
function observeReceipt(saved,failed,root=document.body){
  let fresh=false,cleared=false,error=false;
  const observer=new MutationObserver(records=>{
    for(const change of records){
      const node=change.target.nodeType===3?change.target.parentElement:change.target;
      if(!node || !node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) || node.closest('textarea,[contenteditable]'))continue;
      const before=change.type==='characterData'?change.oldValue:[...change.removedNodes].map(el=>el.textContent).join('');
      const after=change.type==='characterData'?change.target.textContent:[...change.addedNodes].map(el=>el.textContent).join('');
      if(before===after || (before||'').length>120 || (after||'').length>120)continue;
      if(saved.test(before) && !saved.test(after))cleared=true;
      if(cleared && saved.test(after) && !saved.test(before))fresh=true;
      if(failed.test(after) && !failed.test(before))error=true;
    }
  });
  observer.observe(root,{subtree:true,childList:true,characterData:true,characterDataOldValue:true});
  const timeout=setTimeout(()=>observer.disconnect(),16000);
  return close=>{
    if(close){clearTimeout(timeout);observer.disconnect();}
    return error?'failed':fresh?'confirmed':'unconfirmed';
  };
}

// Scrollable application panels frequently load additional questions when a
// sentinel enters their own viewport. Never use a selector supplied by a model.
function formViewports(request){
  const root=document.scrollingElement;
  if(!root)return;
  const boxes=new Set([root]);
  const ignore='textarea,[contenteditable=true],[role=listbox],[role=grid],[role=tree],[role=menu],[role=option],[inert],[aria-hidden=true]';
  const scanned=new Set();
  for(const field of document.querySelectorAll('input:not([type=hidden],[type=submit],[type=button]),select,textarea,[role=combobox],[contenteditable=true]')){
    if(!field.checkVisibility() || field.parentElement?.closest(ignore))continue;
    for(let el=field.parentElement;el && el!==root;el=el.parentElement){
      if(scanned.has(el))break;
      scanned.add(el);
      if(el.clientHeight>=100 && el.scrollHeight>el.clientHeight+4 && /^(?:auto|scroll)$/u.test(getComputedStyle(el).overflowY) &&
        !el.matches(ignore) && el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))boxes.add(el);
    }
  }
  const entries=[...boxes].map(node=>{
    const route=[];
    if(node!==root)for(let el=node;el.parentElement;el=el.parentElement)
      route.unshift([...el.parentElement.children].indexOf(el));
    return {node,panel:route.join('.'),height:node.clientHeight,offset:Math.round(node.scrollTop),total:node.scrollHeight};
  });
  if(request){
    if(location.href!==request.url)return false;
    const target=entries.find(entry=>entry.panel===request.panel);
    if(!target)return false;
    const {node,height,offset}=target;
    const top=request.direction==='up'?offset-height*.8:Math.max(offset,request.from)+height*.8;
    node.scrollTo({top,behavior:'instant'});
    return Math.round(node.scrollTop)!==offset;
  }
  const [viewport,...panels]=entries.map(({node,...data})=>data);
  return {...viewport,panels};
}

export function controlActions(target,pageUrl){
  const actions=['inspect'];
  const name=target.name+' '+target.label+' '+target.warning+' '+(target.choiceGroup?.label||'')+' '+(target.buttonText||'');
  if(target.contextBlocked || target.authentication || target.privacyReview || target.type==='password' || forbid.test(name))return actions;
  const entry=isApplicationEntry(target);
  if(target.href && !(entry && sameJob(pageUrl,target.href)))return actions;
  if(/推荐码|内推码|推荐人编码|referral code/iu.test(name) && target.value?.trim())return actions;
  if(target.record?.move)return ['inspect','click'];
  const monthDirection=calendarDirection(target.name) || calendarDirection(target.buttonText);
  if(!monthDirection && (target.isButton || target.tag==='BUTTON' || target.href) && [target.name,target.buttonText].some(label=>nextStepLabel.test(label||'')))
    return target.step?['inspect','click']:actions;
  const safeLinkOrControl=target.isButton || (entry && target.tag==='BUTTON') || target.href || target.popup ||
    ['combobox','tab','DisclosureTriangle'].includes(target.role);
  if(target.type!=='file' && target.tag!=='SELECT' && safeLinkOrControl &&
    (target.expanded!=='true' || target.popup || target.month) &&
    !(target.type==='submit' && (target.form || !entry)) && !(entry && target.form) &&
    (entry || editor.test(name) || target.sectionClosed || target.menu || target.opens || target.popup || target.expanded==='false' || ['combobox','DisclosureTriangle'].includes(target.role)) &&
    (!monthDirection || /^\d{4}-\d{2}$/.test(target.month)))actions.push('click');
  if(!target.readOnly && !target.popup && (['text','email','url','tel','number','date','month','textarea'].includes(target.type) || target.editable))
    actions.push('fill');
  if(target.searchable && !target.value?.trim())actions.push('search');
  if(target.tag==='SELECT' || ['option','radio','checkbox'].includes(target.role))actions.push('choose');
  if(target.type==='file' && target.attachment && !target.attachmentViewOnly)actions.push('upload');
  return actions;
}

// Keep observations ordered, while avoiding a separate round-trip wait for
// every single field in a long background form. Actions remain serial per tab.
async function observeNodes(nodes,inspect){
  const results=[];
  for(let start=0;start<nodes.length;start+=8){
    const batch=nodes.slice(start,start+8);
    results.push(...await Promise.all(batch.map(inspect)));
  }
  return results.filter(Boolean);
}

export async function makeEngine(host,page){
  let openedPopup,pendingSearch,uploadWatcher;
  let headerUrl,job={},nextHeaderRead=0;
  const sharedPopupLabels=new Set();
  async function callOnNode(id,fn,returnByValue,args,objectGroup){
    const {object}=await page.cdp('DOM.resolveNode',{backendNodeId:id}).catch(error=>{
      if(staleDom(error))throw Error('STALE_CONTROL');
      throw error;
    });
    try{
      const result=await page.cdp('Runtime.callFunctionOn',{objectId:object.objectId,functionDeclaration:fn.toString(),
        arguments:args.map(value=>({value})),returnByValue,objectGroup});
      if(result.exceptionDetails)throw Error('STALE_CONTROL');return result.result;
    }finally{await page.cdp('Runtime.releaseObject',{objectId:object.objectId}).catch(()=>{});}
  }
  async function onNode(id,fn,...args){return (await callOnNode(id,fn,true,args)).value;}
  // Resolve the live nodes once per observation. Sending the full semantics
  // function once per node dominated the cost of long applications. Group
  // only reads, and keep the individual identity check before every action.
  async function readNodes(nodes,method,...args){
    if(!nodes.length)return [];
    const group='observation-'+randomUUID();
    const declaration='function(args,...nodes){const read=('+method.toString()+');'+
      'return nodes.map(node=>{try{return read.apply(node,args)}catch{return null}})}';
    try{
      const result=[];
      for(let i=0;i<nodes.length;i+=64){
        const part=nodes.slice(i,i+64);
        const refs=await Promise.all(part.map(async ({id})=>{
          const {object}=await page.cdp('DOM.resolveNode',{backendNodeId:id,objectGroup:group});
          return {objectId:object.objectId};
        }));
        const reply=await page.cdp('Runtime.callFunctionOn',{objectId:refs[0].objectId,functionDeclaration:declaration,
          arguments:[{value:args},...refs],returnByValue:true});
        if(!Array.isArray(reply.result?.value) || reply.result.value.length!==part.length)throw Error('NODE_CONTEXT');
        result.push(...reply.result.value);
      }
      return result;
    }catch(error){
      if(staleDom(error))throw error;
      // Nodes in distinct JS worlds cannot share one call. Preserve indices.
      return Promise.all(nodes.map(node=>onNode(node.id,method,...args).catch(()=>null)));
    }finally{await page.cdp('Runtime.releaseObjectGroup',{objectGroup:group}).catch(()=>{});}
  }
  async function watchDraft(saved,failed){
    const {result}=await page.cdp('Runtime.evaluate',{expression:'('+observeReceipt.toString()+')('+saved+','+failed+')'});
    return receiptReader(result);
  }
  function receiptReader(result){
    if(!result.objectId)return;
    const objectId=result.objectId;
    return async(close=false)=>{
      try{
        const response=await page.cdp('Runtime.callFunctionOn',{objectId,returnByValue:true,
          functionDeclaration:'function(close){return this(close)}',arguments:[{value:close}]});
        return response.result.value;
      }finally{
        if(close)await page.cdp('Runtime.releaseObject',{objectId}).catch(()=>{});
      }
    };
  }
  async function stopUploadObserver(){
    const read=uploadWatcher;
    uploadWatcher=undefined;
    if(read)await read(true).catch(()=>{});
  }
  // On a replacement the old success label can disappear and return
  // between two snapshots. Observe only the verified file region.
  async function watchReplacement(target,scope){
    const method={toString:()=> 'function(scope){return ('+attachmentInfo.toString()+')(this,scope,('+observeReceipt.toString()+'));}'};
    const watcher=await callOnNode(target.id,method,false,[scope]);
    if(watcher.type!=='function'){
      if(watcher.objectId)await page.cdp('Runtime.releaseObject',{objectId:watcher.objectId}).catch(()=>{});
      throw Error('ATTACHMENT_REVIEW');
    }
    return receiptReader(watcher);
  }
  // A hidden Chrome target can wait five seconds to acknowledge mouseMoved.
  // Send the same trusted left click at the hit-tested point, without hover
  // or activating a different tab. Do not retry a partially dispatched click.
  async function clickPoint({x,y,hidden}){
    if(!hidden)return page.clickAt(x,y);
    if(!Number.isFinite(x) || !Number.isFinite(y))throw Error('CONTROL_OBSCURED');
    for(const type of ['mousePressed','mouseReleased']){
      await page.cdp('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1});
    }
  }
  // Opening a menu legitimately changes its expanded state, placeholder
  // and display text. The field identity and repeated row must stay fixed.
  const pickerMethod={toString:()=> 'function(request,localChoices,expected){'+
    'if(expected){const now=('+controlIdentity.toString()+')(this);'+
    'if([0,1,2,3,4,6,10,11,12].some(i=>(expected[i]??null)!==(now[i]??null)))return;'+
    'const record=('+repeatContext.toString()+')(this,'+JSON.stringify(experienceHeadings)+');'+
    'if(JSON.stringify(record??null)!==JSON.stringify(expected.at(-6)??null))return;}'+
    'return ('+readPicker.toString()+')(this,('+popupDisplay.toString()+'),request,localChoices,('+pickerTags.toString()+'));}'};
  const localChoices=owner=>asksRank(owner) || asksEducationLevel(owner);
  const pickerState=(owner,request=null)=>onNode(owner.id,pickerMethod,request,localChoices(owner),owner.identity);
  async function observePicker(owner){
    const panel=await pickerState(owner);
    if(page.sharedTab || !waitingForRows(panel))return panel;
    // A hidden Chrome tab may have suspended the virtual list before the
    // scroll handler ran. Give it another frame and read the same owner.
    await renderBackgroundPage(page);
    return pickerState(owner);
  }
  async function dismissPicker(owner,url){
    if(openedPopup!==owner.id || owner.value || owner.selectedText || !localChoices(owner))return false;
    const panel=await pickerState(owner);
    if(!panel?.items?.length || panel.value || panel.search ||
      !await pickerState(owner,{kind:'dismiss',url,expected:JSON.stringify(panel)}))return false;
    await renderBackgroundPage(page);
    const closed=await pickerState(owner);
    if(!closed || closed.busy || closed.items || closed.value)return false;
    if(openedPopup===owner.id)openedPopup=undefined;
    return true;
  }
  async function actPicker(owner,url,expected,{index,kind,query,previousQuery,top}){
    if((await page.info()).url!==url)throw Error('PAGE_CHANGED');
    const mark='cd-'+randomUUID(),selector='[data-careerdesk-action="'+mark+'"]';
    const point=await pickerState(owner,{index,kind,mark,expected,url,previousQuery,top});
    if(point==='list-changed')
      throw Object.assign(Error('STALE_CONTROL'),{pickerRedrawn:!page.sharedTab && !localChoices(owner)});
    if(kind==='scroll'?point!==true:!Number.isFinite(point?.x) || !Number.isFinite(point?.y))throw Error('STALE_CONTROL');
    if(kind==='scroll'){await renderBackgroundPage(page);return;}
    try{
      if(kind==='search'){
        const ok=await page.evaluate(({selector,query,url,previousQuery})=>{
          const el=document.querySelector(selector);
          if(location.href!==url || !el || el.value!==(previousQuery||'') || el.readOnly || el.disabled)return false;
          el.focus();
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,query);
          el.dispatchEvent(new Event('input',{bubbles:true}));return true;
        },{selector,query,url,previousQuery});
        if(!ok)throw Error('STALE_CONTROL');
      }else{
        await clickPoint(point);
        if(kind==='option' && openedPopup===owner.id && localChoices(owner))openedPopup=undefined;
      }
    }finally{
      await page.evaluate(selector=>document.querySelector(selector)?.removeAttribute('data-careerdesk-action'),selector).catch(()=>{});
    }
  }

  async function clearSearch(){
    if(!pendingSearch)return;
    const {id,query,url}=pendingSearch;
    pendingSearch=undefined;
    await onNode(id,function(query,url){
      if(location.href!==url || !this.isConnected || this.value!==query || this.readOnly || this.disabled)return;
      const setter=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(this),'value')?.set;
      if(!setter)return;
      setter.call(this,'');this.dispatchEvent(new Event('input',{bubbles:true}));
    },query,url).catch(()=>{});
  }

  async function popupOptions(owner,known){
    const group='options-'+randomUUID();
    try{
    const {objectId}=await callOnNode(owner.id,function(){
      const linkedId=this.getAttribute('aria-controls') || this.getAttribute('aria-owns') || this.parentElement?.getAttribute('aria-controls');
      const linked=linkedId && document.getElementById(linkedId);
      const nearby=this.parentElement?.parentElement;
      const panelSelector='[role=listbox],[role=menu],[role=grid],[class*=dropdown i],[class*=popup-menu i]';
      const visiblePanels=panels=>{
        const matches=[...panels].filter(panel=>panel.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) &&
          !panel.contains(this) && !panel.querySelector('input:not([type=hidden]),textarea,select'));
        return matches.filter(panel=>!matches.some(parent=>parent!==panel && parent.contains(panel)));
      };
      let visible=visiblePanels(linked?[linked]:nearby?.querySelectorAll(panelSelector)||[]);
      if(!linked && !visible.length && document.activeElement===this)
        visible=visiblePanels(document.querySelectorAll(panelSelector));
      if(visible.length!==1)return [];
      const optionSelectors='li,[class*=option i],[class*=item i]';
      const named=[...visible[0].querySelectorAll(optionSelectors)].filter(node=>getComputedStyle(node).cursor==='pointer');
      const optionLabels=named.filter(node=>node.matches('[class*=option i][class*=label i]') && !node.children.length && node.innerText?.trim());
      const roots=named.filter(node=>!named.some(parent=>parent!==node && parent.contains(node)));
      const candidates=roots.length?roots.flatMap(root=>{
        const labels=optionLabels.filter(label=>root.contains(label));
        return labels.length?labels:[root];
      }):[...visible[0].querySelectorAll('div,span')].filter(node=>!node.childElementCount && getComputedStyle(node).cursor==='pointer');
      return candidates.filter(option=>
        option.checkVisibility() && getComputedStyle(option).pointerEvents!=='none' &&
        !option.closest('a,button,[inert],:disabled,[role=option],[role=menuitem],[aria-disabled=true],[class~=disabled i],[class*="-disabled" i]') &&
        !option.querySelector('a,button,input,select,textarea,[role=option]') && Boolean(option.innerText?.trim()));
    },false,[],group);
    if(!objectId)return [];
    const {result}=await page.cdp('Runtime.getProperties',{objectId,ownProperties:true});
    const entries=result.filter(entry=>/^\d+$/u.test(entry.name) && entry.value?.objectId);
    if(!entries.length)return [];
    const method=withControlIdentity(function(identity){
      const name=this.innerText?.trim().split(/\r?\n/u)[0]?.trim();
      if(!name || name.length>80 || !this.isConnected || !this.checkVisibility())return;
      return {identity,name,tag:this.tagName,selected:this.getAttribute('aria-selected')==='true'};
    });
    const {result:metadata}=await page.cdp('Runtime.callFunctionOn',{objectId,returnByValue:true,
      functionDeclaration:'function(){const read=('+method.toString()+');return this.map(node=>read.call(node))}'});
    const seen=new Set(known.map(item=>item.id));
    return await observeNodes(entries,async property=>{
      const meta=metadata?.value?.[property.name];
      if(!meta)return;
      const {node}=await page.cdp('DOM.describeNode',{objectId:property.value.objectId});
      const id=node.backendNodeId;
      if(!seen.has(id))return {...meta,id,ref:'node-'+id,role:'option',heading:owner.heading,owner:owner.name,
        ownerNodeId:owner.id,dateSegment:owner.dateSegment};
    });
    }finally{await page.cdp('Runtime.releaseObjectGroup',{objectGroup:group}).catch(()=>{});}
  }
  async function snapshot(){
    // An AJAX update or a row move may invalidate DOM node IDs between
    // querySelectorAll and describeNode. Repeat the observation, never the click.
    for(let attempt=0;;attempt++){
      try{return await observe();}
      catch(error){
        if(!staleDom(error))throw error;
        if(attempt===3)throw Error('STALE_CONTROL');
        await delay(80*(attempt+1));
      }
    }
  }
  async function observe(){
    const ax=await page.snapshot();
    const calendar=openedPopup?await onNode(openedPopup,calendarMethod()).catch(()=>null):null;
    const nodes=ax.nodes.filter(n=>inputRoles.has(n.role) && !n.disabled);
    const document=await page.cdp('DOM.getDocument',{depth:0});
    const nativeInputs=await page.cdp('DOM.querySelectorAll',{nodeId:document.root.nodeId,
      selector:'input:not([type=hidden],[type=file],[type=submit],[type=button],[type=reset],[type=image]),textarea,select,[contenteditable=true],[contenteditable=plaintext-only],[role=combobox],[role=radio],[role=checkbox],:is(div,span)[tabindex][aria-expanded]:is([aria-controls],[aria-owns])'});
    const known=new Set(nodes.map(node=>node.id));
    const described=await observeNodes(nativeInputs.nodeIds,async nodeId=>page.cdp('DOM.describeNode',{nodeId}));
    for(const {node} of described){
      if(!known.has(node.backendNodeId))nodes.push({id:node.backendNodeId,name:'',role:''});
    }
    const metadata=await readNodes(nodes,withControlIdentity(function(identity,proxy,calendar,calendarOwnerId){
        const el=this;if(!(el instanceof Element) || !el.isConnected || el.ownerDocument!==window.top.document ||
          el.matches(':disabled') || el.closest('[aria-disabled=true],[inert]'))return;
        const visible=node=>node?.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
        const reviewOnly=!proxy && !visible(el);
        if(reviewOnly){
          // Some checkmarks are drawn on an empty label with a visible policy
          // paragraph alongside it. Do not turn the label into a click proxy.
          if(el.type!=='checkbox' || el.closest('[hidden],[aria-hidden=true],[role=checkbox]'))return;
          const label=el.closest('label'),note=label?.nextElementSibling;
          if(!visible(label) || !note?.matches('p,span,div,small,[role=note]') || !visible(note) ||
            label.parentElement.querySelectorAll('input,select,textarea,[role=checkbox]').length!==1)return;
        }
        if(el.getRootNode().host?.matches('input[type=date],input[type=month]'))return;
        const [captionMeta,popup,record,dateSegment,popupSelection,sectionClosed,choiceGroup,step]=identity.slice(-8);
        if(!popup && el.matches('div[tabindex]:not([role]),span[tabindex]:not([role])') && !el.isContentEditable)return;
        const caption=captionMeta?.text || '';
        if(el.matches('[readonly]') && !popup && !el.matches('[aria-controls][aria-haspopup],[role=combobox][aria-controls]'))return;
        if(el.matches('option') && el.closest('select'))return;
        const region=el.closest('fieldset,section,article,[role=region],[role=group]');
        const heading=record?.position?record.heading+' '+record.position:
          record?.heading || region?.getAttribute('aria-label') || region?.querySelector('legend,h2,h3,h4')?.textContent || '';
        const described=(el.getAttribute('aria-describedby')||'').split(/\s+/).map(id=>document.getElementById(id)?.innerText||'').join(' ');
        const list=el.closest('[role=listbox],[role=grid],[role=menu]');
        const owner=list?.id && [...document.querySelectorAll('[aria-controls]')].find(c=>c.getAttribute('aria-controls')===list.id);
        const currentCalendar=calendar&&document.getElementById(calendar.panelId);
        const inCalendar=Boolean(currentCalendar?.contains(el));
        const day=inCalendar?calendarDay(el,calendarDate):undefined;
        if(day?.disabled)return;
        const linkedPanel=el.getAttribute('aria-controls') || el.getAttribute('aria-owns') || (popup?el.parentElement?.getAttribute('aria-controls'):null);
        const monthPanel=el.matches('button[type=button][aria-controls]')&&document.getElementById(linkedPanel);
        const month=calendar && (inCalendar || linkedPanel===calendar.panelId)?calendar.month:
          monthPanel?.matches?.('[role=grid],[role=listbox]') && monthPanel.querySelector('time[datetime]')?.dateTime;
        const searchable=popup && !el.readOnly && (el.matches('[aria-autocomplete=list],[aria-autocomplete=both]') ||
          /搜索|查找|search|filter|^请?输入./iu.test(el.placeholder||''));
        const explicitLabel=el.getAttribute('aria-label') || String(identity[4]||'').trim() || identity[8].filter(text=>text.trim()).join(' ');
        const fallbackRole=el.getAttribute('role') || (el.tagName==='SELECT'?(el.multiple?'listbox':'combobox'):
          ['checkbox','radio'].includes(el.type)?el.type:'textbox');
        const {authentication,checkContext,checkHasLink}=identity.at(-10);
        const buttonSelection=popup && el.tagName!=='INPUT'?(el.getAttribute('aria-valuetext') || el.innerText || '').trim():'';
        const selected=buttonSelection && !/^(?:请选择|请输入|选择|请搜索|select |choose |yyyy|年[ /-]月)/iu.test(buttonSelection)?buttonSelection:'';
        return {identity,caption,associatedLabels:captionMeta?.names,popup,searchable,record,dateSegment,sectionClosed,choiceGroup,step,explicitLabel,fallbackRole,placeholder:el.placeholder,tag:el.tagName,type:el.isContentEditable?'textarea':el.type||'',label:el.getAttribute('aria-label')||el.title||el.placeholder||'',
          authentication,checkContext,checkHasLink,labelProxy:Boolean(proxy),reviewOnly,
          dialCode:captionMeta?.dialCode,dialCodeControl:captionMeta?.dialCodeControl,pairedName:captionMeta?.pairedName,nameGroup:captionMeta?.nameGroup,
          titles:captionMeta?.titles,neighbours:captionMeta?.neighbours,countryHint:captionMeta?.countryHint,masked:captionMeta?.masked,
          firstOption:el.type==='select-one'?el.options[0]?.text:undefined,
          firstSelected:el.type==='select-one' && el.selectedIndex===0,
          maxLength:el.maxLength>=0?el.maxLength:undefined,
          heading:heading.trim().slice(0,100),warning:[described,el.title,region?.querySelector(':scope > h2,:scope > h3,:scope > legend')?.textContent,el.parentElement?.querySelector(':scope > small,:scope > p')?.innerText].filter(Boolean).join(' '),
          value:authentication?'':popup && el.tagName!=='INPUT'?selected:el.isContentEditable?el.innerText.trim():el.value??el.textContent?.trim()?.slice(0,80),
          form:!!el.form,expanded:el.getAttribute('aria-expanded') ??
            (el.matches('summary') && el.parentElement?.matches('details')?String(el.parentElement.open):null),
          checked:el.checked ?? (el.getAttribute('aria-checked')==='true'),
          selected:el.getAttribute('aria-selected')==='true',selectedTexts:el.selectedOptions&&[...el.selectedOptions].map(o=>o.text),
          multiple:el.type==='checkbox'||el.getAttribute('role')==='checkbox'||list?.getAttribute('aria-multiselectable')==='true',
          owner:owner?.getAttribute('aria-label'),ownerId:owner?.id,listId:list?.id,ownerNodeId:day?calendarOwnerId:undefined,
          calendarDate:day?.date,domId:el.id,readOnly:el.readOnly,month,
          nativeInvalid:Boolean(el.willValidate && !el.validity?.valid || el.getAttribute('aria-invalid')==='true'),
          required:Boolean(el.required || el.getAttribute('aria-required')==='true' || captionMeta?.required || dateSegment?.required ||
            choiceGroup?.required || el.type==='checkbox' && !choiceGroup && /^[*＊✱]|[*＊✱]$/u.test(checkContext?.trim()||'')),
          individuallyRequired:Boolean(el.required || el.getAttribute('aria-required')==='true'),
          inputMode:el.inputMode,pattern:el.hasAttribute('pattern'),min:el.getAttribute('min'),max:el.getAttribute('max'),
          inputStep:el.getAttribute('step'),initialValue:authentication?null:el.getAttribute('value'),
          selectedText:el.selectedOptions?.[0]?.text || popupSelection || selected,opts:el.tagName==='SELECT'?[...el.options]
            .filter(option=>!option.disabled && !option.hidden && !option.closest('optgroup[disabled],optgroup[hidden]')).map(option=>option.text):undefined,
          href:el.closest('a[href]')?.href,menu:el.getAttribute('aria-haspopup'),editable:el.isContentEditable,
          opens:linkedPanel || (inCalendar?calendar.panelId:undefined),isButton:el.matches('button[type=button],[role=button],summary'),
          buttonText:el.matches('button,[role=button],summary,a')?el.innerText?.trim():''};
      }),calendar,openedPopup);
    const unscopedUploads=new Set();
    const controls=await observeNodes(nodes.map((n,index)=>({n,meta:metadata[index]})),async ({n,meta})=>{
      if(!meta)return;
      if(meta.type==='file'){
        const attachment=await onNode(n.id,attachmentInfoMethod()).catch(()=>null);
        if(attachment?.review)unscopedUploads.add(attachment.key);
        if(attachment?.key && !attachment.problem)Object.assign(meta,attachmentState(attachment));
      }
      const ref='node-'+n.id;
      const caption=meta.caption?.replace(/^[\s*＊✱]+|[\s*＊✱:：]+$/gu,'');
      const cleanPrompt=text=>text?.trim().replace(/^[*＊✱\s]+|[*＊✱\s]+$/gu,'').replace(/^(?:请输入|请选择|请填写|请搜索)\s*/u,'');
      const placeholder=cleanPrompt(meta.placeholder);
      const fallbackName=n.name && n.name!==meta.placeholder?.trim()?
        (['text','email','tel','url'].includes(meta.type)?cleanPrompt(n.name):n.name):placeholder || n.name || meta.label;
      // Some sites split the dates of a record into two year/month groups.
      // Resolve "入学时间" and "毕业时间" against the same source range.
      const side=meta.record?.position && meta.dateSegment?.side==='single' &&
        dateSide({type:'text',name:meta.dateSegment.label});
      const segment=side?{...meta.dateSegment,side}:meta.dateSegment;
      const labelIsSelection=meta.popup && meta.selectedText &&
        meta.explicitLabel?.trim().normalize('NFKC')===meta.selectedText.trim().normalize('NFKC');
      const useCaption=caption && !['checkbox','radio','file'].includes(meta.type) && (!meta.explicitLabel || labelIsSelection);
      const name=segment?(segment.label || (segment.side==='start'?'开始时间':'结束时间'))+'（'+(segment.unit==='year'?'年':'月')+'）':
        useCaption?caption:meta.popup && meta.tag!=='INPUT' && meta.explicitLabel?meta.explicitLabel:fallbackName || meta.explicitLabel || '';
      if(meta.pairedName && foreignContext(meta))meta.pairedName=false;
      // An enclosing fieldset does not turn separate agreements into one
      // multi-choice question. Count and protect each actual statement.
      let privacy;
      if(meta.type==='checkbox' && (meta.reviewOnly || !name || meta.choiceGroup)){
        privacy=privacyCaption(meta.checkContext);
        // A mandatory check with a detached explanation still deserves its
        // own review item if the wording is unfamiliar. Never infer a click.
        if(!privacy && meta.individuallyRequired && meta.checkContext && (meta.reviewOnly || !name)){
          privacy='待确认的勾选项';
          meta.detachedStatement=true;
        }
      }
      if(meta.reviewOnly && !privacy)return;
      if(privacy){
        meta.choiceGroup=undefined;
        meta.required ||= /^[*＊✱]|[*＊✱]$/u.test(meta.checkContext.trim());
      }
      return {...meta,dateSegment:segment,ref,id:n.id,name:meta.calendarDate || privacy || meta.attachmentLabel || name,privacyReview:Boolean(privacy),
        role:meta.calendarDate?'option':meta.popup?'combobox':n.role||meta.fallbackRole};
    });
    const popupCaptions=new Map();
    for(const control of controls){
      if(!control.popup || !control.explicitLabel || !control.caption)continue;
      const captions=popupCaptions.get(control.explicitLabel) || new Set();
      captions.add(control.caption);popupCaptions.set(control.explicitLabel,captions);
    }
    for(const [label,captions] of popupCaptions)if(captions.size>1)sharedPopupLabels.add(label);
    for(const control of controls){
      if(control.popup && control.caption && !control.dateSegment && sharedPopupLabels.has(control.explicitLabel))
        control.name=control.caption.replace(/^[\s*＊✱]+|[\s*＊✱:：]+$/gu,'');
    }
    for(const control of controls){
      if(!['option','menuitem'].includes(control.role))continue;
      const matches=controls.filter(candidate=>candidate.popup && (control.ownerId && candidate.domId===control.ownerId ||
        control.listId && candidate.opens===control.listId));
      if(matches.length!==1)continue;
      const owner=matches[0];
      control.ownerNodeId=owner.id;control.owner=owner.name;control.heading=owner.heading;
      if(owner.dateSegment)control.dateSegment=owner.dateSegment;
    }
    if(!openedPopup){
      const shown=controls.filter(control=>control.popup && control.expanded==='true' && control.opens);
      if(shown.length===1 && await onNode(shown[0].id,calendarMethod()).catch(()=>null)){
        openedPopup=shown[0].id;
        return observe();
      }
    }
    const popup=controls.find(control=>control.popup && control.id===openedPopup);
    if(popup)controls.push(...await popupOptions(popup,controls).catch(()=>[]));
    const fileNodes=await page.cdp('DOM.querySelectorAll',{nodeId:document.root.nodeId,selector:'input[type=file]'});
    for(const nodeId of fileNodes.nodeIds){
      const {node}=await page.cdp('DOM.describeNode',{nodeId});
      const id=node.backendNodeId;
      if(controls.some(control=>control.id===id))continue;
      const attachment=await onNode(id,attachmentInfoMethod()).catch(()=>null);
      if(attachment?.review)unscopedUploads.add(attachment.key);
      if(!attachment?.key || attachment.problem)continue;
      controls.push({ref:'node-'+id,id,name:attachment.label,role:'button',type:'file',tag:'INPUT',
        ...attachmentState(attachment),value:'',heading:'当前申请附件'});
    }
    const body=ax.nodes.filter(n=>['heading','StaticText','alert','status'].includes(n.role)).map(n=>n.name).join('\n');
    const login=controls.some(control=>control.authentication) || ax.nodes.some(n=>n.role==='dialog' && /登录|sign in|verification/i.test(n.name)) ||
      await page.evaluate(()=>[...document.querySelectorAll('dialog,[role=dialog],[aria-modal=true]')].some(el=>el.checkVisibility() && /登录|扫码|sign in|log in/iu.test(el.innerText)));
    const loading=await page.evaluate(()=>document.readyState==='loading' ||
        [...document.querySelectorAll('main[aria-busy=true],form[aria-busy=true],[role=status][aria-busy=true],[role=region][aria-busy=true]')]
          .some(node=>node.checkVisibility()));
    const viewport=await page.evaluate(formViewports);
    // A single-page application may mount its heading after the first scan.
    // Cache per route and stop probing as soon as both names are available.
    if(headerUrl!==ax.url){headerUrl=ax.url;job={};nextHeaderRead=0;}
    if(!loading && (!job.company || !job.position) && performance.now()>=nextHeaderRead){
      const header=await page.evaluate(readJobHeader,ax.url).catch(()=>null);
      if(header)job={...job,...jobIdentity(header)};
      nextHeaderRead=performance.now()+750;
    }
    return {url:ax.url,title:ax.title,job,controls,unscopedUploads:[...unscopedUploads],body,login,loading,viewport,openedPopupRef:popup?.ref,calendar};
  }
  async function inspect(target){
    return onNode(target.id,function(){
      const inputModes=['none','text','decimal','numeric','tel','search','email','url'];
      return {nativeLabel:Boolean(this.labels?.length),hasFormatConstraint:this.hasAttribute('pattern'),
        inputMode:inputModes.includes(this.inputMode)?this.inputMode:undefined,
        maxLength:this.maxLength>=0?this.maxLength:undefined,
        editable:!this.readOnly && !this.matches(':disabled,[aria-disabled=true]')};
    });
  }
  async function scroll(direction,from=0,panel='',url){
    const moved=await page.evaluate(formViewports,{direction,from,panel,url});
    if(moved)await renderBackgroundPage(page,{lazyForm:true});
    return moved;
  }
  async function act(target,verb,value,pageUrl,{replacePrefilled=false}={}){
    if((await page.info()).url!==pageUrl)throw Error('PAGE_CHANGED');
    if(!controlActions(target,pageUrl).includes(verb) || verb==='inspect')throw Error('ACTION_REVIEW');
    if(pendingSearch && !(verb==='choose' && (target.ownerNodeId===pendingSearch.id || target.ownerId===pendingSearch.domId && target.ownerId)))await clearSearch();
    const opensForm=verb==='click' && isApplicationEntry(target);
    const advancesStep=verb==='click' && target.step;
    const replaceObserved=verb==='fill' && replacePrefilled && Boolean(target.value?.trim());
    let previousUpload;
    if(verb==='choose'){
      const wanted=matchingChoices(target,value);
      if(!wanted.length || (target.type==='select-multiple' && wanted.length!==selections(value).length))
        throw Error('OPTION_UNAVAILABLE');
      if(target.checked || target.selected)return;
    }else if(verb==='upload'){
      if(target.type!=='file' || typeof value!=='string' || !isAbsolute(value))throw Error('ATTACHMENT_REVIEW');
      const file=await stat(value).catch(()=>null);
      if(!file?.isFile())throw Error('ATTACHMENT_MISSING');
      const m=await onNode(target.id,attachmentInfoMethod());
      if(!m || m.problem || m.viewOnly || m.key!==target.attachment || Boolean(m.scope.split)!==Boolean(target.separateFileList) ||
        JSON.stringify(m.context)!==JSON.stringify(target.fileContext) || !(m.empty || m.replace && m.files.length===1))throw Error('ATTACHMENT_REVIEW');
      if(m.formats && !m.formats.includes(extname(value).toLowerCase()))throw Error('ATTACHMENT_REVIEW');
      previousUpload={scope:m.scope,context:m.context,id:target.id,size:file.size,modified:file.mtimeMs,
        clearReceipt:!m.acknowledged,clearCard:!m.files.includes(basename(value)),
        emptySelection:m.selected.length===0};
    }else if(verb==='fill'){
      if(Number.isInteger(target.maxLength) && value.length>target.maxLength)throw Error('TEXT_TOO_LONG');
      if(!replaceObserved && target.value?.trim() && target.value!==value)throw Error('EXISTING_VALUE_REVIEW');
    }
    const mark='cd-'+randomUUID();
    const selector='[data-careerdesk-action="'+mark+'"]';
    const issue=await onNode(target.id,withControlIdentity(function(identity,proxy,expected,mark,url,verb,answer,replaceValue,contextual,readCaption){
      const hit=verb==='choose' && proxy || this;
      if(!this.isConnected || (!hit.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) && verb!=='upload') || location.href!==url ||
         this.matches(':disabled') || this.closest('[aria-disabled=true],[inert]') || hit.hasAttribute('data-careerdesk-action'))return 'STALE_CONTROL';
      // Neighbours are evidence for a contextual decision, not part of an
      // independent control. An unrelated conditional field may just appear.
      const evidence=contextual?undefined:(key,part)=>key==='neighbours'?undefined:part;
      if(expected && JSON.stringify(identity,evidence)!==JSON.stringify(expected,evidence))return 'STALE_CONTROL';
      if(verb==='choose' && (this.checked || this.getAttribute('aria-checked')==='true'))return 'STALE_CONTROL';
      if(verb==='fill' || verb==='search'){
        if(this.readOnly)return 'STALE_CONTROL';
        const current=this.isContentEditable?this.textContent:this.value;
        if(replaceValue!==null?current!==replaceValue:current?.trim() && current!==answer)return 'EXISTING_VALUE_REVIEW';
        if(contextual && this.tagName==='INPUT'){
          // Focusing a control may synchronously replace the label or owner.
          this.focus({preventScroll:true});
          if(!this.isConnected || this.value!==current ||
            JSON.stringify(identity.at(-8))!==JSON.stringify(readCaption()))return 'STALE_CONTROL';
        }
      }
      hit.setAttribute('data-careerdesk-action',mark);
      if(verb!=='upload'){
        const {x,y,width,height}=hit.getBoundingClientRect();
        if(!hit.contains(document.elementFromPoint(x+width/2,y+height/2)))
          hit.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
      }
      return null;
    }),target.identity,mark,pageUrl,verb,value,replaceObserved?target.value:null,Boolean(target.contextApproved));
    if(issue)throw Error(issue);
    let release;
    try{
      if(opensForm){
        const details=await page.evaluate(()=>/职位描述|岗位职责|job description|responsibilities/iu.test(document.body.innerText) &&
          ![...document.querySelectorAll('input[type=email],input[type=tel],textarea,dialog,[role=dialog]')].some(el=>el.checkVisibility()));
        if(!details)throw Error('ACTION_REVIEW');
        release=await host.protectEntry(page);
      }
      if(advancesStep){
        const valid=await onNode(target.id,function(fromId){
          const panel=document.getElementById(fromId);
          return Boolean(panel && [...panel.querySelectorAll('input,select,textarea')].every(field=>
            !field.willValidate || field.validity.valid));
        },advancesStep.fromId);
        if(!valid)throw Error('NEXT_STEP_REVIEW');
        release=await host.protectEntry(page,{inDocument:true});
      }
      if(verb==='search')pendingSearch={id:target.id,query:value,url:pageUrl,domId:target.domId};
      if(verb==='upload'){
        await stopUploadObserver();
        if(!previousUpload.clearReceipt && !previousUpload.scope.split){
          uploadWatcher=await watchReplacement(target,previousUpload.scope);
          previousUpload.watch=uploadWatcher;
        }
        try{await page.cdp('DOM.setFileInputFiles',{backendNodeId:target.id,files:[value]});}
        catch(error){await stopUploadObserver();throw error;}
      }else if(verb==='fill' || verb==='search' || verb==='choose' && target.tag==='SELECT'){
        const changed=await onNode(target.id,function(v,labels,search,replaceValue,observed){
          const original=this.isContentEditable?this.textContent:this.value;
          if(this.matches(':disabled') || this.closest('[inert],[aria-disabled=true]') || this.readOnly ||
            (replaceValue!==null && original!==replaceValue))return false;
          if(this.tagName==='INPUT' || this.tagName==='TEXTAREA'){
            this.focus({preventScroll:true});
            // A focus handler can populate, replace, or lock an empty field.
            if(!this.isConnected || this.value!==original || this.readOnly || this.matches(':disabled') ||
              this.closest('[inert],[aria-disabled=true]'))return false;
          }
          if(this.isContentEditable)this.textContent=v;
          else if(this.tagName==='SELECT'){
            const enabled=[...this.options].filter(option=>!option.disabled && !option.hidden &&
              !option.closest('optgroup[disabled],optgroup[hidden]'));
            if(!observed || original!==observed.value ||
                JSON.stringify([...this.selectedOptions].map(o=>o.text))!==JSON.stringify(observed.selectedTexts) ||
                JSON.stringify(enabled.map(o=>o.text))!==JSON.stringify(observed.opts) ||
                labels.some(label=>enabled.filter(option=>option.text===label).length!==1))return false;
            if(this.multiple){
              for(const option of enabled)option.selected=labels.includes(option.text);
            }else this.selectedIndex=enabled.find(option=>option.text===labels[0]).index;
          }
          else {
            if(replaceValue===null && original?.trim() && original!==v)return false;
            const setter=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(this),'value')?.set;
            if(!setter)return false;
            setter.call(this,v);
          }
          this.dispatchEvent(new Event('input',{bubbles:true}));
          if(!search){this.dispatchEvent(new Event('change',{bubbles:true}));this.blur();}
          return true;
        },value,matchingChoices(target,value),verb==='search',replaceObserved?target.value:null,
        target.tag==='SELECT'?{value:target.value,selectedTexts:target.selectedTexts,opts:target.opts}:null);
        if(!changed)throw Error('STALE_CONTROL');
      }else {
        const point=await onNode(target.id,function(mark){
          const hit=[this,...(this.labels||[])].find(node=>node.getAttribute('data-careerdesk-action')===mark);
          if(!hit)return null;
          const rect=hit.getBoundingClientRect();
          const left=Math.max(0,rect.left),right=Math.min(document.documentElement.clientWidth,rect.right);
          const top=Math.max(0,rect.top),bottom=Math.min(document.documentElement.clientHeight,rect.bottom);
          if(right<=left || bottom<=top)return null;
          for(const v of [.5,.25,.75])for(const h of [.5,.25,.75]){
            const x=left+(right-left)*h,y=top+(bottom-top)*v;
            if(hit.contains(document.elementFromPoint(x,y)))return {x,y,hidden:document.hidden};
          }
          return null;
        },mark);
        if(!point)throw Error('CONTROL_OBSCURED');await clickPoint(point);
      }
      if(verb==='fill' && !target.editable)await onNode(target.id,function(){this.blur();}).catch(()=>{});
      if(advancesStep){
        const deadline=performance.now()+1800;
        while(!await page.evaluate(isFormStepVisible,advancesStep)){
          if((await page.info()).url!==pageUrl || performance.now()>=deadline)throw Error('NEXT_STEP_REVIEW');
          await delay(150);
        }
        if((await page.info()).url!==pageUrl)throw Error('PAGE_CHANGED');
      }
      if(verb==='click' && target.popup)openedPopup=target.id;
      else if(verb==='choose' || verb==='click' && !target.month)openedPopup=undefined;
      if(verb==='search')openedPopup=target.id;
      return previousUpload;
    }finally{
      if(release){await delay(500);await release();}
      await page.evaluate(sel=>document.querySelector(sel)?.removeAttribute('data-careerdesk-action'),selector).catch(()=>{});
    }
  }
  function attachmentInfoMethod(){return {toString:()=> 'function(observed){return ('+attachmentInfo.toString()+')(this,observed);}'};}
  function calendarMethod(){return {toString:()=> 'function(){return ('+readCalendar.toString()+')(this,('+calendarMonth.toString()+'),('+calendarDay.toString()+'),('+calendarDate.toString()+'));}'};}
  function attachmentState(info){
    return {attachment:info.key,attachmentViewOnly:info.viewOnly,attachmentFiles:info.files,attachmentAcknowledged:info.acknowledged,
      autoParse:info.autoParse,fileContext:info.context,
      ...(info.scope.split?{attachmentLabel:info.label,separateFileList:true,attachmentListed:info.listed,attachmentFailed:info.failed}:{}),
      ...(info.required?{required:true}:{})};
  }
  async function verifyUpload(target,value,baseline){
    if(!baseline)return false;
    const meta=await onNode(target.id,attachmentInfoMethod(),target.id===baseline.id?baseline.scope:null).catch(()=>null);
    baseline.cardVerified=false;
    delete baseline.proof;
    if(!meta || meta.problem || meta.failed || meta.key!==target.attachment || meta.scope.split!==baseline.scope.split ||
      JSON.stringify(meta.context)!==JSON.stringify(baseline.context))return false;
    const expected=basename(value);
    if(!meta.acknowledged)baseline.clearReceipt=true;
    if(baseline.watch && baseline.watch===uploadWatcher){
      const status=await baseline.watch().catch(()=>undefined);
      if(status==='confirmed' && target.id===baseline.id)baseline.clearReceipt=true;
      if(baseline.clearReceipt || status==='failed')await stopUploadObserver();
      if(status==='failed')return false;
    }
    if(!meta.files.includes(expected))baseline.clearCard=true;
    const freshSelection=baseline.emptySelection && meta.selected.length===1 && meta.selected[0]===expected;
    baseline.cardVerified=(baseline.clearCard || freshSelection) && meta.files.length===1 && meta.files[0]===expected;
    const confirmed=meta.files.length===1 && meta.files[0]===expected && meta.acknowledged && baseline.clearReceipt;
    if((confirmed || baseline.cardVerified) && page.targetId){
      // Remember the upload attempt even if a widget clears its FileList.
      // Only a still-verifiable selection can count as confirmed on retry.
      const selected=meta.selected.length===1 && meta.selected[0]===expected &&
        meta.selection?.size===baseline.size && Math.abs(meta.selection.modified-baseline.modified)<2;
      baseline.proof={targetId:page.targetId,id:target.id,key:meta.key,path:value,depth:meta.scope.depth,tag:meta.scope.tag,split:meta.scope.split,context:meta.context,
        size:baseline.size,modified:baseline.modified,selectedAt:selected?meta.selection.modified:null,confirmed,clearReceipt:baseline.clearReceipt};
    }
    return confirmed;
  }
  // Only a continuation of the same in-memory task may reuse a selection.
  // A filename alone cannot establish that the chosen file is still there.
  async function sameUpload(target,value,proof){
    if(!Number.isFinite(proof?.selectedAt) || proof.targetId!==page.targetId || proof.id!==target.id || proof.path!==value ||
      proof.key!==target.attachment || target.attachmentFiles?.length!==1)return false;
    const file=await stat(value).catch(()=>null);
    if(!file?.isFile() || proof.size!==file.size || proof.modified!==file.mtimeMs)return false;
    const meta=await onNode(target.id,attachmentInfoMethod()).catch(()=>null);
    return Boolean(meta && !meta.problem && !meta.failed && meta.key===proof.key &&
      meta.scope.depth===proof.depth && meta.scope.tag===proof.tag && meta.scope.split===proof.split &&
      JSON.stringify(meta.context)===JSON.stringify(proof.context) &&
      meta.files.length===1 && meta.files[0]===basename(value) &&
      meta.selected.length===1 && meta.selected[0]===meta.files[0] && meta.selection?.size===proof.size &&
      meta.selection.modified===proof.selectedAt);
  }
  async function closedEmptyMenu(target,url){
    if(!target.identity || !target.popup || target.searchable || target.value || target.selectedText ||
      target.tag!=='INPUT' || target.expanded!==null || !controlActions(target,url).includes('click'))return false;
    // Some custom pickers have no aria-expanded. A tab switch can blur one
    // before its list mounts. Require an empty, unchanged owner, no associated
    // panel and no visible detached menu. Never toggle an ambiguous active list.
    return onNode(target.id,withControlIdentity(function(identity,proxy,expected,url){
      if(location.href!==url || !this.isConnected || this.ownerDocument!==window.top.document ||
        JSON.stringify(identity)!==JSON.stringify(expected) || this.value || this.matches(':disabled') ||
        this.closest('[aria-disabled=true],[inert],[aria-expanded=true]') ||
        !this.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return false;
      const visible=node=>node?.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
      for(const element of [this,this.parentElement]){
        for(const key of ['aria-controls','aria-owns']){
          const ids=(element.getAttribute(key)||'').split(/\s+/u).filter(Boolean);
          if(ids.some(id=>visible(document.getElementById(id))))return false;
        }
      }
      const panels='[role=dialog],dialog[open],[role=listbox],[role=tree],[role=grid],[role=menu],[role=option],'+
        '[class*=dropdown i],[class*=popup i],[class*=popover i],[class*=picker-panel i]';
      return ![...document.querySelectorAll(panels)].some(panel=>!panel.contains(this) && visible(panel) &&
        !panel.querySelector('input:not([type=hidden]),select,textarea'));
    }),target.identity,url).catch(()=>false);
  }
  async function enterEmptyText(target,value,url){
    if(!target.identity || target.value || !value || target.popup || !controlActions(target,url).includes('fill'))return false;
    const focused=await onNode(target.id,withControlIdentity(function(identity,proxy,expected,url){
      if(location.href!==url || !this.isConnected || this.ownerDocument!==window.top.document ||
        JSON.stringify(expected)!==JSON.stringify(identity) || this.matches(':disabled,[readonly]') ||
        this.closest('[aria-disabled=true],[inert]') || !this.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) ||
        !this.matches('input:not([type]),input[type=text],input[type=email],input[type=tel],input[type=url],textarea'))return false;
      if(this.value)return false;
      this.focus({preventScroll:true});
      return this.isConnected && document.activeElement===this && !this.value && location.href===url;
    }),target.identity,url).catch(()=>false);
    if(!focused || !await onNode(target.id,withControlIdentity(function(identity,proxy,expected,url){
      return location.href===url && this.isConnected && document.activeElement===this && !this.value &&
        !this.matches(':disabled,[readonly]') && !this.closest('[aria-disabled=true],[inert]') &&
        JSON.stringify(expected)===JSON.stringify(identity);
    }),target.identity,url).catch(()=>false))return false;
    await page.cdp('Input.insertText',{text:value});
    await onNode(target.id,function(){if(document.activeElement===this)this.blur();}).catch(()=>{});
    return true;
  }
  return {exploration:formBrowser(host,page),snapshot,inspect,scroll,act,closedEmptyMenu,enterEmptyText,verifyUpload,sameUpload,clearSearch,watchDraft,readPicker:observePicker,actPicker,dismissPicker,
    close:async()=>{await stopUploadObserver();await clearSearch();}};
}
