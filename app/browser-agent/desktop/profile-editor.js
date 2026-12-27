import { catalog,attachments,truthKey,timeline,recordKey,range,fieldKey,fixedLabels,globalLabel,matches } from '../windows/profile-schema.mjs';
import { educationRows,orderedProfile,originEntries } from '../windows/profile.mjs';
export { createResumeImport } from './resume-import.js';

// Legacy record IDs stay attached to the same values, including after sorting.
export function createProfileEditor(panels,navigation,chooseAttachment){
  const displayNames={学历:'学历 / 学位',籍贯:'籍贯 / 户籍地',角色:'角色 / 职务'};
  const narrative=/介绍|简介|描述|概述|内容|摘要|评价|成果|职责|贡献|课程|技能|背景|经历$|用途|补充|说明|突出|主要工作|使用场景|知识|工具|沟通能力|项目亮点|评测结果|工作方向/u;
  const wide=/住址|通讯地址|通信地址|链接|网址|个人主页|仓库地址|起止时间|起止日期|起止年月/u;
  // Keep previously entered, recognizable facts editable in their normal
  // section without adding an empty field or a catch-all import section.
  const legacyFields={
    身份信息:['个人编号','身份证号码','护照号码'],
    个人概述:['其他说明'],
    求职意向:['意向部门','意向业务线','目标部门','专业类别','预计毕业时间','预计毕业日期','预计获取双证时间'],
    实习安排:['可远程实习','是否接受远程实习','可实习时间'],
    投递与面试:['推荐码','内推码'],
    专业技能:['主要语言','外语水平','技能方向','编程工具','技术栈','资格考试日期','证书获取月份','培训起止时间']
  };
  let current=catalog[0].name,sections,inputs,originalKeys,unmapped,sortEducation;
  function element(tag,text,className){
    const node=document.createElement(tag);
    if(text)node.textContent=text;
    if(className)node.className=className;
    return node;
  }
  function button(text,action,cls){
    const node=element('button',text,cls);
    node.type='button';node.onclick=action;
    return node;
  }
  function activate(name,scroll=false){
    current=sections.has(name)?name:catalog[0].name;
    for(const [key,{panel,tab}] of sections){
      panel.hidden=key!==current;
      tab.setAttribute('aria-pressed',String(key===current));
    }
    if(scroll)window.scrollTo(0,0);
  }
  function field(grid,key,name,content=''){
    const cell=element('div','','profileField');
    const attachment=attachments.has(key);
    const label=element('label');
    label.append(element('span',Object.hasOwn(displayNames,name)?displayNames[name]:name));
    cell.append(label);grid.append(cell);
    let input;
    function editor(value,long){
      const node=element(long?'textarea':'input');
      if(long)node.rows=/介绍|描述|内容|课程|职责|背景/u.test(name)?4:3;
      else{
        node.type=/手机|电话/u.test(name)?'tel':'text';
        if(/邮件|邮箱/u.test(name))node.inputMode='email';
        if(/链接|个人主页|GitHub|网址/u.test(name))node.inputMode='url';
        if(/^(?:姓|姓氏)$/u.test(name))node.placeholder='分栏填写时使用，复姓请填全';
        if(/^(?:名|名字)$/u.test(name))node.placeholder='分栏填写时使用，不含姓';
        if(/年月|月份|日期|时间/u.test(name))node.placeholder=range.test(name)?'YYYY-MM 至 YYYY-MM':/结束/u.test(name)?'YYYY-MM 或至今':'YYYY-MM 或 YYYY-MM-DD';
        if(attachment)node.placeholder='选择本机文件或填写路径';
      }
      node.autocomplete='off';node.spellcheck=false;
      node.value=value;
      cell.classList.toggle('wideField',long || attachment || wide.test(name));
      if(input)input.replaceWith(node);else label.append(node);
      input=node;
      if(long || attachment)return;
      const expand=(text,cursor)=>{
        editor(text,true);
        input.focus({preventScroll:true});input.setSelectionRange(cursor,cursor);
        input.dispatchEvent(new Event('input',{bubbles:true}));
      };
      node.onpaste=event=>{
        const text=event.clipboardData?.getData('text/plain') || '';
        if(!/[\r\n]/u.test(text))return;
        event.preventDefault();
        expand(node.value.slice(0,node.selectionStart)+text+node.value.slice(node.selectionEnd),node.selectionStart+text.length);
      };
      node.oninput=()=>{if(node.value.length>90)expand(node.value,node.selectionStart);};
    }
    const text=String(content??'');
    editor(text,!attachment && (narrative.test(name) || /[\r\n]/u.test(text) || text.length>90));
    inputs.set(cell,{key,read:()=>input.value.trim()});
    if(attachment){
      cell.classList.add('attachmentField');
      cell.append(button('选择文件',async()=>{
        const file=await chooseAttachment(key);
        if(file){input.value=file;input.dispatchEvent(new Event('input',{bubbles:true}));}
      }));
    }
    return cell;
  }

  function populate(grid,names,remaining,prefix=''){
    const period=prefix && names.includes('开始时间') && [...remaining.values()].find(item=>range.test(item.label));
    for(const name of names){
      const key=prefix?prefix+name:fieldKey(name);
      if(name==='籍贯' && !prefix){
        const choices=originEntries(Object.fromEntries([...remaining].map(([k,item])=>[k,item.value])));
        if(choices.length>1){
          for(const [k] of choices)remaining.delete(k);
          const cell=field(grid,key,name);
          const input=cell.querySelector('input');
          input.placeholder='请核对两种不同的写法';
          const options=element('div','','originChoices');
          const choose=value=>{
            input.value=value;
            input.dispatchEvent(new Event('input',{bubbles:true}));
          };
          for(const [key,value] of choices)options.append(button(globalLabel(key)+' · '+value,()=>choose(value)));
          input.addEventListener('input',()=>{
            for(const [k] of choices)unmapped.delete(k);
            options.hidden=true;
          },{once:true});
          for(const [k,value] of choices)unmapped.set(k,value);
          cell.append(options);
          continue;
        }
      }
      const entry=remaining.get(key) || [...remaining.values()].find(item=>matches(name,item.label));
      if(!entry && period && timeline.includes(name)){
        if(name==='开始时间'){
          field(grid,period.key,period.label,period.value);remaining.delete(period.key);
        }
        continue;
      }
      if(entry)remaining.delete(entry.key);
      field(grid,entry?.key || key,name==='学历' || name==='籍贯'?name:entry?.label || name,entry?.value);
    }
  }
  function recordGroup(panel,type,names,entries){
    const heading=element('div','','recordHeading');
    const list=element('div','','recordList');
    const education=type==='教育经历';
    const core=['教育经历','实习经历','项目经历'].includes(type);
    let nextId=Math.max(0,...entries.keys())+1;
    const add=button('＋ 添加'+type,()=>{
      const card=append(nextId++,new Map(),true);
      renumber();
      card.querySelector('input,textarea').focus();
    });
    const headingTitle=panel.querySelector('h2');
    const title=headingTitle?.textContent===type?headingTitle:element('h3',type);
    const amount=element('small','','recordCount');
    heading.append(title,amount,add);
    panel.append(heading);
    if(education){
      panel.classList.add('educationPanel');
      panel.append(element('p','按结束时间自动倒序排列，在读优先。','educationHint'));
      sortEducation=()=>{
        const rows=educationRows(values());
        const cards=new Map([...list.children].map(card=>[card.dataset.id,card]));
        const sorted=rows.map(row=>cards.get(recordKey.exec(row[0])[2])).filter(Boolean);
        for(const card of cards.values())if(!sorted.includes(card))sorted.push(card);
        sorted.forEach((card,i)=>{if(list.children[i]!==card)list.insertBefore(card,list.children[i]);});
        renumber();
      };
    }
    panel.append(list);
    function renumber(){
      amount.textContent=list.children.length>1?'共 '+list.children.length+' 条':'';
      for(const [i,card] of [...list.children].entries()){
        card.querySelector('.recordNumber').textContent=String(i+1).padStart(2,'0');
        if(education)card.querySelector('.recordLevel').textContent=i===0?'最高学历':'';
        const remove=card.querySelector('.removeRecord');
        remove.hidden=core && list.children.length===1;
        remove.title='删除第 '+(i+1)+' 条'+type;
        remove.setAttribute('aria-label',remove.title);
      }
    }
    function append(id,remaining,expanded){
      const card=element(education?'section':'fieldset','','recordEditor');
      card.dataset.id=String(id);
      const top=element('div','','recordBar');
      const grid=element('div','','profileGrid');
      populate(grid,names,remaining,'label:'+type+'['+id+'].');
      for(const entry of remaining.values())field(grid,entry.key,entry.label,entry.value);
      const title=element('span','','recordName');
      const toggle=button('',()=>open(grid.hidden),'recordToggle');
      const when=element('span','','recordTime');
      toggle.append(element('span','','recordNumber'),title);
      if(education)toggle.append(element('span','','recordLevel'));
      toggle.append(when);
      const describe=()=>{
        const name=inputs.get(grid.children[0]).read() || (education?'填写学校信息':'未填写'+type);
        const level=education && inputs.get(grid.children[1]).read();
        title.textContent=level?name+' · '+level:name;
        const times=[...grid.children].filter(cell=>/时间|日期|年月|月份|日期范围/u.test(cell.querySelector('label span').textContent));
        when.textContent=times.map(cell=>inputs.get(cell).read()).filter(Boolean).join(' – ');
      };
      function open(on){
        grid.hidden=!on;
        toggle.setAttribute('aria-expanded',String(on));
      }
      const remove=button(education?'删除':'−',()=>{
        const cells=[...grid.children];
        if(cells.some(cell=>inputs.get(cell).read()) && !confirm('删除这条'+type+'及全部内容？保存资料后生效。'))return;
        for(const cell of cells)inputs.delete(cell);
        card.remove();renumber();add.focus({preventScroll:true});
        panels.dispatchEvent(new Event('input',{bubbles:true}));
      },'removeRecord');
      top.append(toggle,remove);
      card.append(top,grid);list.append(card);
      grid.addEventListener('input',describe);
      describe();open(expanded);
      return card;
    }
    for(const [id,items] of entries)append(id,items,education || !list.children.length);
    if(!entries.size && core)append(nextId++,new Map(),true);
    renumber();
    if(education){
      // Don't move a record while the user is typing a date.
      list.addEventListener('focusout',event=>{
        if(event.target.matches('input,textarea') && !event.target.closest('.recordEditor')?.contains(event.relatedTarget))
          sortEducation();
      });
    }
  }
  function section(name){
    const panel=element('section','','profilePanel');
    const tab=button(name,()=>activate(name,true));
    navigation.append(tab);panels.append(panel);
    sections.set(name,{panel,tab});
    panel.append(element('h2',name));
    return panel;
  }
  function truthOption(panel,checked){
    const option=element('label','','truthOption');
    const box=element('input');box.type='checkbox';box.checked=checked;
    const text=element('span','允许勾选必填的资料真实性声明');
    text.append(element('small','仅限确认本次填写的资料真实。涉及背景调查、协议、额外授权或跳转链接时，留给你本人核对。'));
    option.append(box,text);panel.append(option);
    inputs.set(option,{key:truthKey,read:()=>box.checked?'同意':''});
  }
  function render(data){
    inputs=new Map();unmapped=new Map();sections=new Map();navigation.replaceChildren();panels.replaceChildren();
    originalKeys=Object.keys(data);
    const global=new Map(),groups=new Map();
    const granted=/^(?:是|有|勾选|已确认|确认|同意|yes|true)$/iu.test(data[truthKey] || '');
    for(const config of catalog)for(const type of Object.keys(config.records || {}))groups.set(type,new Map());
    for(const [key,value] of Object.entries(data)){
      if(key===truthKey)continue;
      const match=recordKey.exec(key);
      const id=Number(match?.[2]);
      if(match && id>0 && Number.isSafeInteger(id) && groups.has(match[1])){
        const records=groups.get(match[1]);
        if(!records.has(id))records.set(id,new Map());
        records.get(id).set(key,{key,label:match[3],value});
      }else{
        const label=fixedLabels.get(key) || (id===0?match[3]:key.replace(/^label:/u,''));
        global.set(key,{key,label,value,group:match?.[1]});
      }
    }
    for(const config of catalog){
      const panel=section(config.name);
      for(const [title,names] of Object.entries(config.groups || {})){
        const grid=element('div','','profileGrid');
        panel.append(element('h3',title,'fieldGroup'),grid);
        populate(grid,names,global);
        for(const [key,entry] of global){
          if(!legacyFields[title]?.includes(entry.label))continue;
          field(grid,key,entry.label,entry.value);
          global.delete(key);
        }
      }
      for(const [type,names] of Object.entries(config.records || {}))recordGroup(panel,type,names,groups.get(type));
      if(config.more){
        const extra=element('details','','profileExtra');
        const grid=element('div','','profileGrid');
        extra.append(element('summary',config.more[0]),grid);
        panel.append(extra);
        populate(grid,config.more,global);
        extra.open=[...grid.children].some(cell=>inputs.get(cell).read());
      }
      if(config.name==='基本信息')truthOption(panel,granted);
    }
    // Legacy extensions round-trip without recreating an unstructured form.
    for(const {key,value} of global.values())unmapped.set(key,value);
    sortEducation();
    activate(current);
  }
  function values(){
    const values=new Map(unmapped);
    for(const {key,read} of inputs.values()){
      const value=read();
      if(!value)continue;
      if(values.has(key))throw Error('请检查同一条记录中的重复字段。');
      values.set(key,value);
    }
    // Stable source order matters for experiences with matching or unknown dates.
    const result=Object.create(null);
    for(const key of originalKeys)if(values.has(key))result[key]=values.get(key);
    for(const [key,value] of values)result[key]=value;
    return orderedProfile(result);
  }
  return {render,values,hiddenKeys:()=>[...unmapped.keys()],sortEducation:()=>sortEducation(),activate};
}
