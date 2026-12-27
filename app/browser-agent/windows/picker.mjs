import { setTimeout as wait } from 'node:timers/promises';
import { dateInputValue, selections, splitDateRange, sameBirthMonth, asksRank, equivalentChoice } from './choices.mjs';
import { asksEducationLevel } from './education.mjs';
import { calendarDate } from './date-calendar.mjs';

// Serialize the same chip reader for both the open picker and the closed
// control. Only inspect the current field, never tags in a neighbouring row.
export function pickerTags(owner,panel){
  const nearby=owner.parentElement?.parentElement;
  const alone=node=>node && !node.matches('form,main,body,html') &&
    [...node.querySelectorAll('input:not([type=hidden]),textarea,select,[role=combobox]')].every(el=>el===owner || el.contains(owner));
  const row=alone(nearby)?nearby:alone(owner.parentElement)?owner.parentElement:null;
  if(!row)return [];
  const selector='[role=listitem],[data-tag],[class*=chip i],[class*=tag-label i]';
  return [...row.querySelectorAll(selector)].filter(node=>!node.contains(owner) &&
    !node.querySelector(selector) && node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) &&
    !node.closest('[role=listbox],[role=tree],[role=menu],[role=option]') && !panel?.contains(node))
    .map(node=>String(node.getAttribute('aria-label')||node.innerText||'').normalize('NFKC').trim().replace(/\s+/gu,' ')).filter(Boolean);
}

// Serialized into the document. The owner is the field the agent just opened.
// Never expose the candidate elements or an arbitrary selector to the model.
export function readPicker(owner,display,request,localChoices=false,readTags=pickerTags){
  const doc=owner.ownerDocument;
  const visible=node=>node?.isConnected && node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
  if(!visible(owner) || doc!==window.top.document || owner.closest('[inert],[aria-disabled=true],:disabled'))return;
  const clean=text=>String(text??'').normalize('NFKC').trim().replace(/\s+/gu,' ');
  const ids=[owner,owner.parentElement].flatMap(element=>['aria-controls','aria-owns'].flatMap(name=>
    (element?.getAttribute(name)||'').split(/\s+/u).filter(Boolean)));
  const linked=[...new Set(ids.map(id=>doc.getElementById(id)).filter(visible))];
  const panelSelector='[role=dialog],[role=listbox],[role=tree],[role=grid],[class*=datepicker i],[class*=date-panel i],[class*=picker-panel i],[class*=cascader-menu i]';
  const nearby=owner.parentElement?.parentElement;
  const candidates=linked.length?linked:[...(nearby?.querySelectorAll(panelSelector)||[])].filter(visible);
  // Some short, non-searchable lists expose neither listbox nor option
  // roles. Only inspect a sibling under the current field's own wrapper.
  const optionLabel='[class*=option-label i]';
  let localList;
  if(localChoices && !ids.length && !candidates.length && nearby?.matches('[class*=dropdown i],[class*=select i]') &&
    nearby.querySelectorAll('input:not([type=hidden]),select,textarea').length===1){
    const menus=[...nearby.querySelectorAll('[class*=dropdown i],[class*=popup i]')].filter(node=>
      visible(node) && !node.contains(owner) && !node.querySelector('input,button,textarea,select,a,[role=button]') &&
      [...node.querySelectorAll(optionLabel)].filter(visible).length>=2);
    if(menus.length===1){localList=menus[0];candidates.push(localList);}
  }
  // Some read-only calendars render an unlabelled sibling under the input
  // wrapper. Require repeated date cells locally; never guess a global popup.
  const dateCells='[class*=year-item i],[class*=month-item i],[class*=day-item i],[class*=date-item i]';
  if(!ids.length && !candidates.length && owner.readOnly && nearby && !nearby.matches('body,form,main')){
    const local=[...nearby.querySelectorAll('[class*=dropdown i],[class*=popup i],[class*=popover i]')].filter(visible);
    candidates.push(...local.filter(node=>!node.contains(owner) && node.querySelectorAll(dateCells).length>=4));
  }
  if(!ids.length && !candidates.length && (owner.getAttribute('aria-expanded')==='true' || doc.activeElement===owner))
    candidates.push(...[...doc.querySelectorAll(panelSelector)].filter(visible));
  // A neighbouring row may own the only visible list. Explicit links win
  // even when that list happens to lie under the current input's wrapper.
  const otherOwners=[...doc.querySelectorAll('[aria-controls],[aria-owns]')].filter(el=>
    el!==owner && !el.contains(owner) && !owner.contains(el) && visible(el));
  const foreign=new Set(otherOwners.flatMap(el=>['aria-controls','aria-owns'].flatMap(attr=>
    (el.getAttribute(attr)||'').split(/\s+/u).filter(Boolean))));
  const roots=candidates.filter(node=>node!==owner && !node.contains(owner) &&
    !candidates.some(other=>other!==node && !other.contains(owner) && other.contains(node)));
  const panel=roots.length===1 && !foreign.has(roots[0].id)?roots[0]:null;
  const ownerValue=clean(owner.tagName==='INPUT'?owner.value || display(owner):owner.getAttribute('aria-valuetext') || owner.innerText);
  const tags=readTags(owner,panel);
  const observation={value:ownerValue,tags};
  if(!panel || panel.contains(owner) || panel.matches('main,body,form') || panel.closest('[inert],[aria-disabled=true]'))return observation;
  if(panel.getAttribute('aria-busy')==='true' || panel.querySelector('[aria-busy=true]'))return {...observation,busy:true};
  if(panel.querySelector('a[href],input[type=password],input[type=file],textarea,button[type=submit],input[type=submit]') ||
    /提交|投递|申请确认|确认申请|同意|隐私|授权|验证码|登录|删除|submit|apply now|confirm|privacy|sign in/iu.test(panel.innerText))return observation;
  const dates=panel.querySelectorAll(dateCells).length>=4;
  const interactive='button,[role=button],[role=option],[role=treeitem],[role=gridcell],[role=menuitem],[role=checkbox],li,td,[data-date],[class*=option i],[class*=menu-item i]'+
    (dates?','+dateCells+',[class*=doubleLeft i],[class*=doubleRight i],[class*=selector-year i],[class*=selector-month i]':'');
  const choices=localList?[...panel.querySelectorAll(optionLabel)].filter(node=>visible(node) && !node.children.length &&
    node.innerText.trim() && getComputedStyle(node).cursor==='pointer'):[...panel.querySelectorAll(interactive)].filter(node=>visible(node) &&
    (node.matches('button,[role=button],[role=option],[role=treeitem],[role=gridcell],[role=menuitem],[role=checkbox],[data-date],td') ||
      getComputedStyle(node).cursor==='pointer'));
  const elements=choices.filter(node=>!choices.some(other=>other!==node && node.contains(other) && other.matches('button,[role=button],[role=option],[role=gridcell],[role=checkbox]')));
  const lists=[...panel.querySelectorAll('[role=listbox],[role=tree],[role=group],[role=menu],ul')].filter(visible);
  const items=elements.map(node=>{
    const primary=node.querySelector('[class*=option-label i],[class*=item-label i]');
    const text=clean(primary?.innerText || node.innerText?.split(/\r?\n/u)[0]);
    const arrow=dates && node.matches('[class*=doubleLeft i]')?'上页':dates && node.matches('[class*=doubleRight i]')?'下页':'';
    const label=clean(node.getAttribute('aria-label') || node.title || arrow);
    const role=node.getAttribute('role') || (localList?'option':'');
    // Calendar cells often put the disabled state on their surrounding
    // wrapper, e.g. the extra years on both ends of a decade.
    const wrapper=dates && node.matches(dateCells)?node.closest('[class*=item-wrapper i],[class*=year-wrapper i],[class*=date-wrapper i],[class*=day-wrapper i]'):null;
    const classes=String(node.className||'')+' '+(wrapper?.className||'');
    const list=node.parentElement?.closest('[role=listbox],[role=tree],[role=group],[role=menu],ul');
    const forbidden=node.matches('button:not([type=button])') && node.form || node.hasAttribute('formaction') ||
      node.closest('a[href],[inert],[aria-disabled=true],:disabled') || node.querySelector('a[href],button,textarea,select,input:not([type=checkbox],[type=radio])');
    return {text,label,role,column:lists.indexOf(list),date:clean(node.dataset.date || node.querySelector('time[datetime]')?.dateTime),
      selected:node.matches('[aria-selected=true],[aria-checked=true]') || !!node.querySelector('input:checked') ||
        /(?:^|[-_ ])(?:selected|checked)(?:$|[-_ ])/iu.test(classes),
      disabled:Boolean(forbidden || localList && node.closest('[class~=disabled i],[class*="-disabled" i]') ||
        /(?:^|[-_ ])disabled(?:$|[-_ ])/iu.test(classes) || getComputedStyle(node).pointerEvents==='none'),
      outside:node.getAttribute('data-outside')==='true' || /(?:^|[-_ ])(?:outside|other-month|prev-month|next-month)(?:$|[-_ ])/iu.test(classes),
      branch:node.hasAttribute('aria-expanded') || node.hasAttribute('aria-haspopup')};
  });
  const headings=[panel.getAttribute('aria-label'),panel.getAttribute('data-month'),
    ...[...panel.querySelectorAll('h2,h3,h4,[role=heading],[aria-live],time[datetime],[class*=header i],[class*=caption i],[class*=selector-content i],[class*=selector-year i],[class*=selector-month i]')]
      .filter(visible).map(node=>node.getAttribute('datetime') || node.innerText)].map(clean).filter(Boolean);
  const scrollers=[panel,...panel.querySelectorAll('[role=listbox],ul,[class*=scroll i],[class*=virtual i]')].filter(node=>
    visible(node) && node.scrollHeight>node.clientHeight+2 && node.clientHeight>0 && /auto|scroll/u.test(getComputedStyle(node).overflowY));
  const scroll=scrollers.length===1?scrollers[0]:null;
  let advance,partial;
  if(scroll){
    const bounds=scroll.getBoundingClientRect();
    const top=bounds.top+scroll.clientTop,bottom=top+scroll.clientHeight;
    advance=Math.max(1,Math.floor(scroll.clientHeight*.8));
    let last;
    for(const [index,node] of elements.entries()){
      if(!scroll.contains(node))continue;
      const rect=node.getBoundingClientRect();
      const pos=node.getAttribute('aria-posinset')||node.getAttribute('data-index');
      items[index].position=pos && /^\d+$/u.test(pos)?'index:'+pos:'offset:'+Math.round(rect.top-bounds.top+scroll.scrollTop);
      if(rect.top<top-1 || rect.bottom>bottom+1)items[index].clipped=true;
      if(items[index].role!=='option' || !rect.height)continue;
      if(!last || rect.bottom>last.bottom)last=rect;
      // Keep the first partly visible row on the next screen. A fixed
      // percentage can clip it at both edges and skip an exact match.
      if(rect.top>top && rect.top<bottom && rect.bottom>bottom+1 && rect.height<=scroll.clientHeight)
        advance=Math.min(advance,Math.max(1,Math.floor(rect.top-top)));
    }
    // A virtual list can keep the previous screen's last rows mounted
    // while its scroll offset has already changed. Wait for the new rows.
    if(scroll.scrollTop>0 && last && bottom-last.bottom>1 &&
      scroll.scrollHeight-scroll.scrollTop-(last.bottom-top)>scroll.clientHeight &&
      items.every(item=>item.role==='option'))partial=true;
  }
  const inputs=[...panel.querySelectorAll('input:not([type=checkbox],[type=radio],[type=hidden])')].filter(visible);
  const input=inputs[0];
  const search=inputs.length===1 && ['text','search'].includes(input.type) &&
    (input.matches('input[type=search],[role=searchbox],[aria-autocomplete=list]') ||
      /搜索|查找|筛选|关键[字词]|search|filter/iu.test([input.placeholder,input.getAttribute('aria-label')].join(' '))) &&
    !input.matches('[autocomplete~="one-time-code" i],[autocomplete~="current-password" i],[autocomplete~="new-password" i]') &&
    !input.readOnly && !input.disabled && !input.closest('[inert],[aria-disabled=true]')?input:null;
  if(inputs.length && !search)return observation;
  Object.assign(observation,{items,headings,search:search?.value,multiple:panel.matches('[aria-multiselectable=true]') ||
    Boolean(panel.querySelector('[aria-multiselectable=true],input[type=checkbox],[role=checkbox]')),
    tree:panel.matches('[role=tree]') || Boolean(panel.querySelector('[role=treeitem]')) || lists.length>1,
    scroll:scroll?{offset:Math.round(scroll.scrollTop),end:scroll.scrollHeight-scroll.clientHeight<=scroll.scrollTop+2,
      height:scroll.clientHeight,total:scroll.scrollHeight,partial}:undefined,
    uncertainScroll:scrollers.length>1 || undefined});
  if(!request)return observation;
  if(location.href!==request.url)return false;
  if(JSON.stringify(observation)!==request.expected)
    return scroll && (request.kind==='option' || request.kind==='scroll')?'list-changed':false;
  if(request.kind==='dismiss'){
    if(doc.activeElement!==owner || !owner.matches('input') || ownerValue || tags.length ||
      observation.search || items.some(item=>item.selected))return false;
    owner.blur();
    return true;
  }
  if(request.kind==='scroll'){
    if(!scroll)return false;
    if(request.top!==undefined){
      if(!Number.isSafeInteger(request.top) || request.top<0 || request.top>scroll.scrollHeight-scroll.clientHeight+1)return false;
      scroll.scrollTo({top:request.top,behavior:'instant'});
      return true;
    }
    if(observation.scroll.end)return false;
    scroll.scrollBy({top:advance,behavior:'instant'});
    return true;
  }
  const target=request.kind==='search'?search:elements[request.index];
  if(!target || target.hasAttribute('data-careerdesk-action') ||
    request.kind!=='search' && (items[request.index].disabled || items[request.index].clipped))return false;
  if(request.kind==='search' && target.value!==(request.previousQuery||''))return false;
  target.setAttribute('data-careerdesk-action',request.mark);
  target.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
  const rect=target.getBoundingClientRect(),x=rect.left+rect.width/2,y=rect.top+rect.height/2;
  if(!target.contains(doc.elementFromPoint(x,y))){
    target.removeAttribute('data-careerdesk-action');return false;
  }
  return {x,y,hidden:document.hidden};
}

const normalize=text=>String(text??'').normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();
const monthNames=['january','february','march','april','may','june','july','august','september','october','november','december'];
const chineseMonths=['一','二','三','四','五','六','七','八','九','十','十一','十二'];
function monthNumber(text){
  const label=normalize(text);
  const number=/^(0?[1-9]|1[0-2])\s*月$/u.exec(label)?.[1];
  if(number)return Number(number);
  const index=monthNames.findIndex((name,i)=>label===name || label===name.slice(0,3) || label===chineseMonths[i]+'月');
  return index<0?undefined:index+1;
}
const yearNumber=text=>Number(/^((?:19|20|21)\d{2})\s*年?$/u.exec(normalize(text))?.[1])||undefined;
const dayNumber=text=>Number(/^(0?[1-9]|[12]\d|3[01])\s*[日号]?$/u.exec(normalize(text))?.[1])||undefined;
function readMonth(label){
  const parts=/^(\d{4})\s*(?:年|[-/.])\s*(0?[1-9]|1[0-2])\s*月?$/u.exec(label);
  if(parts)return [+parts[1],+parts[2]];
  const english=/^([a-z]+)\s+(\d{4})$/iu.exec(label);
  if(english && monthNumber(english[1]))return [+english[2],monthNumber(english[1])];
}
const pathParts=value=>String(value).split(/\s*(?:\/|>|＞|→|／)\s*/u).map(part=>part.trim()).filter(Boolean);
const equal=(left,right)=>normalize(left)===normalize(right);
const itemLabel=item=>item.text||item.label;
const itemIs=(item,wanted)=>equal(itemLabel(item),wanted) || equal(item.label,wanted);
function unique(items,match,kind,extra={}){
  const matches=items.flatMap((item,index)=>!item.disabled && match(item)?[index]:[]);
  if(matches.length===1)return {kind,index:matches[0],...extra};
}
function calendarPlan(panel,value,context){
  const normalized=dateInputValue('text',value);
  const parsed=/^(\d{4})-(\d{2})(?:-(\d{2}))?$/u.exec(normalized);
  if(!parsed)return;
  const [,year,month,day]=parsed.map(Number);
  const full=calendarDate(day?normalized:normalized+'-01');
  if(!full)return;
  const {items,headings}=panel;
  const years=items.filter(item=>!item.disabled && !item.outside).map(item=>yearNumber(itemLabel(item))).filter(Boolean);
  const months=items.map(item=>monthNumber(itemLabel(item))).filter(Boolean);
  const days=items.map(item=>dayNumber(itemLabel(item))).filter(Boolean);
  const yearGrid=new Set(years).size>=4;
  const monthGrid=new Set(months).size>=6;
  const dayGrid=days.length>=28 && new Set(days).size>=28;
  const marks=[...headings,...items.filter(item=>!item.role || item.role==='button').map(itemLabel)];
  const distinct=values=>new Set(values.filter(Boolean)).size===1?values.find(Boolean):undefined;
  const dateTitles=marks.map(readMonth).filter(Boolean);
  const currentYear=distinct([...dateTitles.map(date=>date[0]),...marks.map(yearNumber)]);
  const currentMonth=distinct([...dateTitles.map(date=>date[1]),...marks.map(monthNumber)]);
  const pick=(fn,kind,extra)=>unique(items,fn,kind,extra);
  if(yearGrid){
    if(year>=Math.min(...years) && year<=Math.max(...years))
      return pick(item=>!item.outside && yearNumber(itemLabel(item))===year,'year',{setYear:year});
    const earlier=year<Math.min(...years);
    const arrow=earlier?/^(?:上一?(?:十|10)年|上页|前(?:十|10)年|previous (?:decade|years?))$/iu:
      /^(?:下一?(?:十|10)年|下页|后(?:十|10)年|next (?:decade|years?))$/iu;
    return pick(item=>arrow.test(item.label||item.text),'decade');
  }
  if(!monthGrid && !dayGrid)return;
  const shownYear=currentYear||context.year;
  const shownMonth=currentMonth||context.month;
  if(shownYear!==year){
    const select=pick(item=>Boolean(yearNumber(itemLabel(item)) || readMonth(itemLabel(item))) ||
      /^(?:选择年份|切换年份|选择年|choose year|select year)$/iu.test(item.label||item.text),'showYears');
    if(select)return select;
    if(shownYear){
      const direction=shownYear<year?/^(?:下一?年|next year)$/iu:/^(?:上一?年|previous year|prev year)$/iu;
      return pick(item=>direction.test(item.label||item.text),'changeYear');
    }
    return;
  }
  if(monthGrid)return pick(item=>monthNumber(itemLabel(item))===month,'month',{setMonth:month,mayFinish:!day});
  if(shownMonth!==month){
    const select=pick(item=>Boolean(monthNumber(itemLabel(item))) ||
      /^(?:选择月份|切换月份|选择月|choose month|select month)$/iu.test(item.label||item.text),'showMonths');
    if(select)return select;
    if(shownMonth){
      const direction=shownMonth<month?/^(?:下一?个?月|next month)$/iu:/^(?:上一?个?月|previous month|prev month)$/iu;
      return pick(item=>direction.test(item.label||item.text),'changeMonth');
    }
    return;
  }
  if(!day && !context.required)return;
  const candidate=day||1;
  return pick(item=>{
    if(item.outside || dayNumber(item.text)!==candidate)return false;
    const explicit=[item.date,item.label].map(calendarDate).filter(Boolean);
    return !explicit.length || explicit.every(date=>date===full);
  },'day',{mayFinish:true});
}

function panelValue(panel,value,context){
  if(!panel)return false;
  const actual=panel.value;
  if(context.range){
    const pair=splitDateRange(actual);
    return Boolean(pair && ['start','end'].every(side=>pair[side]===context.range[side] ||
      /^\d{4}-\d{2}$/u.test(context.range[side]) && pair[side]===context.range[side]+'-01'));
  }
  if(context.type==='date'){
    const expected=dateInputValue('text',value);
    if(/^\d{4}-\d{2}$/u.test(expected) && dateInputValue('text',actual)===expected)return true;
    return calendarDate(actual)===dateInputValue('date',value) || !panel.items && sameBirthMonth(context.owner,actual,value);
  }
  if(context.type==='tree'){
    const path=pathParts(actual);
    return path.length===context.path.length && path.every((part,index)=>equal(part,context.path[index]));
  }
  if(context.type==='multiple'){
    const result=panel.tags?.length?panel.tags:selections(actual);
    return result.length===context.values.length && context.values.every(label=>result.some(part=>equal(part,label)));
  }
  return equal(actual,value);
}
function pickerType(panel,value){
  if(/^\d{4}-\d{2}(?:-\d{2})?$/u.test(dateInputValue('text',value)) &&
    panel.items.filter(item=>yearNumber(itemLabel(item)) || monthNumber(itemLabel(item)) || dayNumber(itemLabel(item))).length>=4)return 'date';
  if(panel.tree && pathParts(value).length>1)return 'tree';
  if(panel.multiple && selections(value).length)return 'multiple';
  if(panel.search!==undefined || panel.scroll ||
    panel.items.every(item=>['option','menuitem'].includes(item.role)) &&
    panel.items.filter(item=>itemIs(item,value)).length===1)return 'list';
}

function commitAction(items){
  return unique(items,item=>/^(?:确定|应用选择|应用|完成选择|ok)$/iu.test(item.text) &&
    (!item.label || equal(item.label,item.text)) && !['option','checkbox','radio','treeitem'].includes(item.role),'commit',{mayFinish:true});
}
function plan(panel,value,context){
  const {items}=panel;
  if(context.waitingCommit)return commitAction(items);
  if(context.type==='date')return calendarPlan(panel,context.range?.[context.side]||value,context);
  const path=context.path;
  let expected=value;
  if(context.type==='tree'){
    if(context.level===path.length)return commitAction(items);
    expected=path[context.level];
  }
  if(context.type==='multiple'){
    const selected=items.filter(item=>item.selected);
    if(selected.some(item=>!context.values.some(label=>itemIs(item,label))))return;
    if(panel.tags.some(tag=>!context.values.some(label=>equal(tag,label))))return;
    expected=context.values.find(label=>!selected.some(item=>itemIs(item,label)) &&
      !panel.tags?.some(tag=>equal(tag,label)));
    if(!expected)return commitAction(items);
  }
  const match=unique(items,item=>itemIs(item,expected) && !item.selected && !item.clipped &&
    (context.type!=='tree' || item.column===context.column),
    'option',{mayFinish:context.type==='tree'?context.level===path.length-1:context.type!=='multiple'});
  if(match)return match;
  // Only replace text entered by this picker. A pre-existing query belongs to
  // the user and a newly changed query must survive a delayed agent response.
  if((panel.search==='' || context.query && panel.search===context.query) && panel.search!==expected &&
    expected.length>1 && expected.length<81 && !/[\n\r]/u.test(expected))
    return {kind:'search',query:expected,previousQuery:panel.search};
  if(panel.scroll && !panel.scroll.end)return {kind:'scroll'};
}

const messages={year:'选择年份',month:'选择月份',day:'选择日期',showYears:'打开年份列表',showMonths:'打开月份列表',
  changeYear:'切换年份',changeMonth:'切换月份',decade:'切换年份范围',option:'选择候选项',commit:'应用控件内的选择',
  scroll:'滚动候选列表',search:'搜索候选项'};

// A virtual scroller can report its new offset while every mounted row
// is still outside the viewport. Wait for the rows before scrolling again.
export const waitingForRows=panel=>Boolean(panel?.scroll && (panel.scroll.partial ||
  panel.items?.length && panel.items.every(item=>item.clipped)));

// A virtual list can recycle its off-screen rows between inspection and
// dispatch. Only allow a new plan when the visible rows and owner state
// (including the scroll offset) are identical. Never reuse a row index.
function visibleList(panel){
  if(!panel?.scroll || panel.tree || panel.multiple || panel.search!==undefined ||
    panel.value || panel.tags?.length || !panel.items?.length || waitingForRows(panel) ||
    panel.items.some(item=>item.role!=='option' || !item.position || item.selected))return;
  return JSON.stringify({...panel,items:panel.items.filter(item=>!item.clipped)});
}

// Inspect the whole virtual list before choosing a numerical interval or
// qualification. An overlap may represent the same row on two consecutive
// screens. Equal text at different positions still means two candidates.
async function scanEquivalentOptions(panel,{engine,owner,url,value,signal,progress}){
  const uncertain={issue:'OPTION_AMBIGUOUS'};
  const matches=item=>!item.disabled && equivalentChoice(owner,itemLabel(item),value);
  const current=panel.items.filter(matches);
  if(panel.uncertainScroll || panel.search || current.length>1)return uncertain;
  if(!panel.scroll)return {panel,label:current.length?itemLabel(current[0]):undefined};
  const anchor=panel.value;
  const move=async top=>{
    signal.throwIfAborted();
    const old=panel.scroll;
    progress('核对完整候选列表');
    await engine.actPicker(owner,url,JSON.stringify(panel),{kind:'scroll',top});
    let last;
    const end=performance.now()+1800;
    do{
      await wait(110,undefined,{signal});
      const next=await engine.readPicker(owner);
      if(!next || next.search || next.tree || next.multiple || next.uncertainScroll || next.value!==anchor)return;
      if(next.busy || !next.items?.length || !next.scroll || waitingForRows(next)){last=undefined;continue;}
      const {offset,height}=next.scroll;
      if(top===undefined?offset<=old.offset || height && offset-old.offset>height:offset!==top)continue;
      const view=JSON.stringify(next);
      if(view===last)return next;
      last=view;
    }while(performance.now()<end);
  };
  if(panel.scroll.offset>0)panel=await move(0);
  let found;
  for(let n=0;n<32 && panel;n++){
    const candidates=panel.items.filter(matches);
    if(candidates.length>1)return uncertain;
    if(candidates.length){
      const [item]=candidates;
      if(found && (item.position===undefined || found.position!==item.position || itemLabel(item)!==found.label))return uncertain;
      found??={position:item.position,label:itemLabel(item)};
      if(!item.clipped)found.offset=panel.scroll.offset;
    }
    if(!panel.scroll.end){panel=await move();continue;}
    if(!found)return {issue:'MATCHING_OPTION_NOT_FOUND'};
    if(found.offset===undefined)return uncertain;
    if(found.offset!==panel.scroll.offset)panel=await move(found.offset);
    const final=panel?.items.filter(matches);
    if(final?.length!==1 || final[0].clipped || itemLabel(final[0])!==found.label ||
      final[0].position!==found.position)return uncertain;
    return {panel,label:found.label};
  }
  return uncertain;
}

function childColumn(previous,current,parent){
  const labels=(panel,column)=>panel.items.filter(item=>item.column===column).map(item=>itemLabel(item));
  const changed=column=>labels(current,column).length &&
    JSON.stringify(labels(previous,column))!==JSON.stringify(labels(current,column));
  const column=parent.column;
  const child=column+1;
  if(current.items.some(item=>item.column===column && item.selected && !itemIs(item,itemLabel(parent))))return;
  if(changed(child) && current.items.some(item=>item.column===column && itemIs(item,itemLabel(parent))))return child;
  if(current.items.every(item=>item.column===column) && changed(column) &&
    !current.items.some(item=>itemIs(item,itemLabel(parent))))return column;
}

export async function drivePicker({engine,owner,url,value,signal,progress}){
  if(!engine.readPicker || !value)return;
  let panel=await engine.readPicker(owner);
  const ready=panel=>panel && !panel.busy && !waitingForRows(panel) && (panel.items?.length || panel.search==='');
  if(!ready(panel) && !panel?.busy && !owner.menu && !owner.readOnly)return;
  const initialDeadline=performance.now()+1250;
  while(!ready(panel) && performance.now()<initialDeadline){
    await wait(100,undefined,{signal});panel=await engine.readPicker(owner);
  }
  if(!ready(panel))return;
  if(!panel.tree && !panel.multiple && (asksEducationLevel(owner) || asksRank(owner))){
    const result=await scanEquivalentOptions(panel,{engine,owner,url,value,signal,progress});
    if(result.issue)return {ok:false,issue:result.issue};
    panel=result.panel;
    if(result.label)value=result.label;
    else if(asksRank(owner))return {ok:false,issue:'MATCHING_OPTION_NOT_FOUND'};
  }
  const range=/起止|期间|区间|日期范围|就读时间|项目时间|实习时间|工作时间|date range|period/iu.test(owner.name)?splitDateRange(value):undefined;
  if(range && (!/^\d{4}-\d{2}(?:-\d{2})?$/u.test(range.start) ||
    !/^\d{4}-\d{2}(?:-\d{2})?$/u.test(range.end) || range.end<range.start))return;
  const type=pickerType(panel,range?.start||value);
  if(!type)return;
  const context={owner,type,range,side:'start',required:owner.required,path:pathParts(value),values:selections(value),level:0};
  if(type==='tree')context.column=panel.items.find(item=>item.role==='treeitem' || item.role==='option')?.column ?? panel.items[0]?.column;
  const visited=new Set();
  let redraws=0;
  const blocked={ok:false,issue:type==='date'?'CALENDAR_DATE_REVIEW':
    type==='tree'?'PICKER_PATH_REVIEW':'MATCHING_OPTION_NOT_FOUND'};
  for(let count=0;count<60;count++){
    signal.throwIfAborted();
    if(panel?.busy || waitingForRows(panel))return {ok:false,issue:'MENU_OPTIONS_UNOBSERVED'};
    if(!panel)return blocked;
    if(panelValue(panel,value,context) && (!panel.items || !context.waitingCommit && !commitAction(panel.items)))return {ok:true};
    if(!panel.items)return blocked;
    const next=plan(panel,value,context);
    if(!next)return panelValue(panel,value,context)?{ok:true}:blocked;
    const signature=JSON.stringify([context.side,next.kind,next.index,panel]);
    if(visited.has(signature))return blocked;
    visited.add(signature);
    progress((range?context.side==='start'?'起始时间 · ':'结束时间 · ':'')+messages[next.kind]);
    const before=JSON.stringify(panel);
    try{
      await engine.actPicker(owner,url,before,next);
    }catch(error){
      if(!error.pickerRedrawn || type!=='list' || redraws>=2)throw error;
      const previous=visibleList(panel);
      if(!previous)throw error;
      signal.throwIfAborted();
      const fresh=await engine.readPicker(owner);
      if(previous!==visibleList(fresh) || before===JSON.stringify(fresh) ||
        fresh.items.filter(item=>itemIs(item,value)).length>1)throw error;
      panel=fresh;redraws++;
      continue;
    }
    if(next.kind==='search')context.query=next.query;
    if(next.setYear)context.year=next.setYear;
    if(next.setMonth)context.month=next.setMonth;
    const parent=next.kind==='option' && type==='tree' && !next.mayFinish?panel:undefined;
    if(next.kind==='option' && type==='tree')context.level++;
    context.waitingCommit=next.mayFinish && next.kind!=='month';
    const end=performance.now()+(next.kind==='search'?4800:2400);
    let previous,advanced=false;
    do{
      await wait(110,undefined,{signal});
      panel=await engine.readPicker(owner);
      if(waitingForRows(panel)){previous=undefined;continue;}
      const current=JSON.stringify(panel);
      if(panel && !panel.busy && current!==before && current===previous){
        if(parent){
          if(!panel.items?.length)continue;
          const column=childColumn(parent,panel,parent.items[next.index]);
          if(column===undefined)continue;
          context.column=column;advanced=true;
        }
        if(panelValue(panel,value,context) && !panel.items)return {ok:true};
        if(panel.items?.length && (next.kind!=='search' || panel.items.some(item=>itemIs(item,next.query))))break;
      }
      previous=current;
    }while(performance.now()<end);
    if(parent && !advanced)return blocked;
    if(range && next.mayFinish && panel?.items?.length){
      const stage=panel.headings.join(' ');
      if(context.side==='start' && (/结束|截止|终止|end (?:date|month)|until/iu.test(stage) ||
        dateInputValue('text',panel.value)===range.start)){
        context.side='end';context.waitingCommit=false;
        context.year=undefined;context.month=undefined;
      }else if(context.side==='end' && next.kind==='month' && !panel.items.some(item=>dayNumber(item.text))){
        context.waitingCommit=true;
      }
    }
    if(next.kind==='month' && !panel?.items?.length && !panelValue(panel,value,context))return blocked;
  }
  return blocked;
}
