import { dateInputValue, dateSegmentValue, sameDateSegment, splitDateRange, equivalentChoice, inputValue } from './choices.mjs';
import { asksEducationLevel, educationLabels } from './education.mjs';

const keyPattern=/^label:(.+)\[(\d+)\]\.(.+)$/u;
const categories=new Map([
  ['教育经历',['教育经历','教育背景','教育信息']],
  ['工作经历',['工作经历','正式工作经历','任职经历']],
  ['实习经历',['实习经历','实习经验']],
  ['项目经历',['项目经历','项目经验']],
  ['校园 / 社会经历',['校园 / 社会经历','校园经历','社会经历']],
  ['竞赛获奖',['竞赛获奖','获奖经历']],
  ['证书',['证书','资格证书']],
  ['语言能力',['语言能力','外语能力','语言技能']],
  ['作品信息',['作品信息','个人作品']],
  ['游戏经历',['游戏经历','游戏经验']],
  ['论文与研究成果',['论文与研究成果','研究成果']],
]);
export const experienceHeadings=[...categories.values()].flat();
const categoryForHeading=heading=>[...categories].find(([,labels])=>labels.includes(heading))?.[0];
const awardDate=/^(?:获奖)?(?:时间|年月|日期)$/u;
const equivalentLabels=[
  ['学校','学校名称','院校','院校名称','就读院校','毕业院校'],
  ['专业','专业名称','所学专业'],
  educationLabels,
  ['成绩排名','成绩分位'],
  ['研究方向','专业学习方向/研究方向','专业学习方向 / 研究方向'],
  ['获奖时间','获奖年月','获奖日期'],
  ['公司','公司名称','企业名称','工作单位','任职单位','实习单位','单位名称'],
  ['职位名称','职位','岗位','岗位名称','实习岗位'],
  ['项目','项目名称'],
  ['开始时间','起始时间','开始日期','起始日期','开始月份','入学时间','入学日期','入学月份'],
  ['结束时间','结束日期','结束月份','毕业时间','毕业日期','毕业月份'],
];
const startLabel=/^(?:开始|起始|入学)(?:时间|日期|年月|月份|年份)$/u;
const endLabel=/^(?:结束|毕业|获得|颁发)(?:时间|日期|年月|月份|年份)$/u;
const rangeLabel=/^(?:起止(?:时间|日期|年月)|(?:就读|学习|在校|教育|实习|工作|任职|项目)(?:时间|日期|起止时间)|日期范围)$/u;
const ongoingLabel=/^(?:至今|在读|在职|进行中|目前|现在|present|current|ongoing)$/iu;

function dateRank(fact,allowOngoing=false){
  if(allowOngoing && ongoingLabel.test(fact.trim()))return Infinity;
  const normalized=dateInputValue('text',fact);
  const date=/^(\d{4})(?:[-/.](\d{1,2})(?:[-/.](\d{1,2}))?)?$/u.exec(normalized);
  if(!date)return 0;
  const [,year,month,day]=date;
  if((month && (+month<1 || +month>12)) || (day && (+day<1 || +day>31)))return 0;
  return +year*10000+Number(month||0)*100+Number(day||0);
}

export function experiencePlan(profile){
  const groups=new Map();
  for(const [key,value] of Object.entries(profile)){
    const match=keyPattern.exec(key);
    if(!match || !categories.has(match[1]) || Number(match[2])===0)continue;
    const [,category,id,label]=match;
    if(!groups.has(category))groups.set(category,new Map());
    const group=groups.get(category);
    if(!group.has(id))group.set(id,{keys:[],start:0,end:0,rangeStart:0,rangeEnd:0});
    const record=group.get(id);
    record.keys.push(key);
    if(startLabel.test(label))record.start=Math.max(record.start,dateRank(value));
    if(endLabel.test(label) || (category==='论文与研究成果' && label==='日期') ||
      (category==='竞赛获奖' && awardDate.test(label)))
      record.end=Math.max(record.end,dateRank(value,true));
    if(rangeLabel.test(label)){
      const range=splitDateRange(value);
      if(range){record.rangeStart=dateRank(range.start);record.rangeEnd=dateRank(range.end,true);}
    }
  }
  const compare=(a,b)=>a===b?0:a>b?-1:1;
  return [...groups].map(([category,group])=>({
    category,
    rows:[...group.values()].sort((a,b)=>compare(a.end||a.rangeEnd,b.end||b.rangeEnd)||
      compare(a.start||a.rangeStart,b.start||b.rangeStart)).map(record=>record.keys),
  }));
}

export function experienceRow(heading,plan){
  const match=/^(.+?)\s*[#：:]?\s*(\d+)$/u.exec(heading);
  if(!match || !+match[2])return;
  const name=match[1].trim();
  const category=categoryForHeading(name);
  if(category)return {category,position:+match[2],keys:plan.find(item=>item.category===category)?.rows[Number(match[2])-1] || []};
}

export function plannedExperienceRows(scope,plan){
  const category=categoryForHeading(scope?.heading);
  return plan.find(item=>item.category===category)?.rows.length || 0;
}

// Bind a model's category choice to one repeated section, never to a site,
// row value, or browser node. Keep the original identity for stale DOM checks.
const groupId=(page,record)=>JSON.stringify([page.url,record.scope,record.heading]);
export function applySectionBindings(page,bindings){
  const renamed=new Map();
  for(const control of page.controls){
    if(!control.record?.unclassified)continue;
    const heading=bindings.get(groupId(page,control.record));
    if(!heading)continue;
    control.record={...control.record,heading,unclassified:false};
    control.heading=heading+(control.record.position?' '+control.record.position:'');
    if(control.popup)renamed.set(control.id,control.heading);
  }
  for(const option of page.controls){
    if(renamed.has(option.ownerNodeId))option.heading=renamed.get(option.ownerNodeId);
  }
  return page;
}

export function unknownSection(page,plan,bindings,redact){
  if(!plan.length)return;
  const used=new Set(page.controls.filter(field=>field.record && !field.record.unclassified)
    .map(field=>categoryForHeading(field.record.heading)));
  const choices=plan.filter(group=>group.rows.length && !used.has(group.category)).map(group=>({
    category:group.category,
    headings:categories.get(group.category),
    fields:[...new Set(group.rows.flat().map(key=>keyPattern.exec(key)?.[3]).filter(Boolean))].slice(0,32),
  }));
  if(!choices.length)return;
  for(const {record} of page.controls){
    if(!record?.unclassified || !record.adding)continue;
    const id=groupId(page,record);
    if(bindings.has(id))continue;
    const fields=[...new Set(page.controls.filter(c=>c.record?.scope===record.scope && c.record.position===1 &&
      !c.authentication && !c.attachment && (['INPUT','SELECT','TEXTAREA'].includes(c.tag) || c.popup || c.editable))
      .map(c=>redact(c.choiceGroup?.label || c.dateSegment?.label || c.name)).filter(Boolean))].slice(0,32);
    const heading=redact(record.heading);
    if(fields.length<2 || /登录|验证|授权|条款|协议|家庭|紧急|联系人|调查|推荐人|login|consent|family|contact|reference/iu.test(heading))continue;
    // Use the same vocabulary for section evidence and field matching. A
    // split date is one question, and synonymous labels count only once.
    const evidence=choices.map(choice=>{
      const used=new Set(),matches=[];
      for(const question of fields){
        const equivalents=asksEducationLevel({name:question})?educationLabels:equivalentLabels.find(group=>group.includes(question));
        const label=choice.fields.includes(question)?question:choice.fields.find(field=>equivalents?.includes(field));
        if(!label || used.has(equivalents || label))continue;
        used.add(equivalents || label);
        matches.push({question,field:label});
      }
      return {...choice,matches};
    });
    return {id,input:{task:'section',heading,fields,categories:evidence}};
  }
}

export function experienceFieldKeys(row,label){
  const field=label.normalize('NFKC').trim();
  const educationRank=/^(?:排名|成绩排名|成绩分位)$/u;
  if(row.category==='教育经历' && educationRank.test(field))
    return row.keys.filter(key=>educationRank.test(keyPattern.exec(key)?.[3]));
  const exact=row.keys.filter(key=>keyPattern.exec(key)?.[3].normalize('NFKC').trim()===field);
  if(exact.length)return exact;
  if(asksEducationLevel({name:field}))
    return row.keys.filter(key=>asksEducationLevel({name:keyPattern.exec(key)?.[3]}));
  if(row.category==='竞赛获奖' && awardDate.test(field))
    return row.keys.filter(key=>awardDate.test(keyPattern.exec(key)?.[3]||''));
  if(row.category==='教育经历' && /^(?:主修课程|相关课程|主要课程)$/u.test(field))
    return row.keys.filter(key=>/^(?:主修|主要|相关|主修\s*\/\s*相关)课程(?:[（(][^()（）]*成绩单[)）])?$/u.test(keyPattern.exec(key)?.[3]||''));
  const equivalents=equivalentLabels.find(group=>group.includes(field));
  return equivalents?row.keys.filter(key=>equivalents.includes(keyPattern.exec(key)?.[3])):[];
}

// One endpoint may appear in both a date range and an explicit field.
// A finer precision can refine the same month, never change it or override
// an explicit end date with "present". Keep unrelated fields answerable.
export function recordDateSource(row,side,profile){
  if(!row || !['start','end'].includes(side))return;
  const pattern=side==='start'?startLabel:endLabel;
  let source;
  for(const key of row.keys){
    const label=keyPattern.exec(key)?.[3]||'';
    const raw=pattern.test(label)?profile[key]:rangeLabel.test(label)?splitDateRange(profile[key])?.[side]:undefined;
    if(!raw || !dateRank(raw,side==='end'))continue;
    const value=ongoingLabel.test(raw.trim())?'至今':dateInputValue('text',raw);
    if(source && !value.startsWith(source.value) && !source.value.startsWith(value))return {conflict:true};
    if(!source || source.value.length<value.length || value===source.value && pattern.test(label))source={key,value};
  }
  return source;
}

export function experienceDateKeys(row,segment,profile){
  if(segment.side==='single')return experienceFieldKeys(row,segment.label).filter(key=>dateSegmentValue(segment,profile[key]));
  const source=recordDateSource(row,segment.side,profile);
  if(!source?.key || !dateSegmentValue(segment,source.value))return [];
  // Preserve the range key on a four-part range control when a separate
  // month field describes the same endpoint.
  if(/(?:月份|年份)$/u.test(source.key)){
    const range=row.keys.find(key=>rangeLabel.test(keyPattern.exec(key)?.[3]||'') &&
      splitDateRange(profile[key])?.[segment.side]===source.value);
    if(range)return [range];
  }
  return [source.key];
}

export function dateSide(control){
  if(!control.popup && !['month','date','text'].includes(control.type))return;
  if(control.type==='text' && /年份$/u.test(control.name) && !control.dateSegment)return;
  return startLabel.test(control.name)?'start':endLabel.test(control.name)?'end':undefined;
}

export function recordValue(control,key,value){
  // A transcript-backed list may include marks and instructions for use.
  // A course-only question takes the list, never scores or filing notes.
  if(/课程/u.test(control.name) && !/成绩|分数|等级/u.test(control.name) &&
    /^label:教育经历\[\d+\]\.[^.\n]*课程[（(][^()（）]*成绩单[)）]$/u.test(key)){
    return String(value).split(/。\s*(?=课程包含|填写时|注意|说明|成绩单)/u)[0]
      .replace(/[（(]\s*(?:\d{1,3}(?:\.\d+)?\s*分|[A-F][+-]?|优[秀]?|良[好]?|合格)\s*[)）]/gu,'');
  }
  const side=dateSide(control);
  if(!side || !rangeLabel.test(keyPattern.exec(key)?.[3]||''))return value;
  return splitDateRange(value)?.[side];
}

export function recordFieldKeys(row,control,profile){
  if(control.dateSegment)return experienceDateKeys(row,control.dateSegment,profile);
  const direct=experienceFieldKeys(row,control.choiceGroup?.label || control.name);
  if(!dateSide(control))return direct;
  const source=recordDateSource(row,dateSide(control),profile);
  return source?.key && /^\d{4}-\d{2}(?:-\d{2})?$/u.test(source.value)?[source.key]:[];
}

const recordName=/^(?:学校(?:名称)?|院校(?:名称)?|就读院校|毕业院校|(?:公司|企业|任职单位|实习单位|工作单位|用人单位|单位|项目|活动|组织|社团|奖项|竞赛|比赛|证书|论文)(?:名称)?|论文题目|school(?: name)?|university(?: name)?|employer|company(?: name)?|organization|project(?: name)?|certificate(?: name)?|award(?: name)?)$/iu;
const otherIdentity=/^(?:专业(?:名称)?|所学专业|职位(?:名称)?|岗位(?:名称)?|职务|实习岗位|项目角色|role|title|major|position)$/iu;
function readValue(control){
  if(control.tag==='SELECT' && !control.value || control.popup && control.expanded==='true' && !control.selectedText)return '';
  const value=String((control.tag==='SELECT'||control.popup)?control.selectedText||control.value||'':control.value||'').trim();
  return /^(?:请选择|请输入|请搜索|please select|select an option)/iu.test(value)?'':value;
}

function sameField(control,row,profile){
  const value=readValue(control);
  const keys=recordFieldKeys(row,control,profile);
  if(keys.length!==1)return;
  const expected=recordValue(control,keys[0],profile[keys[0]]);
  if(control.dateSegment)return sameDateSegment(control.dateSegment,value,expected);
  const date=dateSide(control)?inputValue(control,expected):expected;
  if(dateSide(control)){
    const normalized=dateInputValue('text',date);
    return Boolean(normalized && dateInputValue('text',value)===normalized);
  }
  return equivalentChoice(control,value,date);
}

function identifyExistingRow(controls,planned,profile,completed){
  const names=controls.filter(control=>recordName.test(control.name) && readValue(control));
  if(!names.length)return;
  const candidates=planned.map((keys,index)=>({keys,index})).filter(row=>{
    const matching=names.map(control=>sameField(control,row,profile)).filter(match=>match!==undefined);
    return matching.length>0 && matching.every(Boolean);
  });
  if(candidates.length===1)return candidates[0].index;
  const other=controls.filter(control=>readValue(control) && (otherIdentity.test(control.name) || asksEducationLevel(control) || control.dateSegment ||
    dateSide(control)));
  const distinct=candidates.filter(row=>{
    const matching=other.map(control=>sameField(control,row,profile)).filter(match=>match!==undefined);
    return matching.length>0 && matching.every(Boolean);
  });
  if(distinct.length===1)return distinct[0].index;
  // Identical schools AND majors do not invalidate this run's verified
  // assignment. New nodes, contradictory facts or an unrecognized row do.
  const assigned=candidates.filter(row=>names.every(control=>
    experienceFieldKeys(row,control.name).some(key=>completed?.get(control.id)?.has(key))) &&
    other.every(control=>sameField(control,row,profile)===true));
  if(assigned.length===1)return assigned[0].index;
  return null;
}

export function existingExperienceOrder(controls,plan,profile,completed){
  const groups=new Map();
  for(const control of controls){
    const record=control.record;
    if(!record?.position || !record.scope)continue;
    const category=categoryForHeading(record.heading);
    const planned=plan.find(item=>item.category===category)?.rows;
    if(!planned?.length)continue;
    if(!groups.has(record.scope))groups.set(record.scope,{category,planned,rows:new Map(),count:record.rows});
    const group=groups.get(record.scope);
    if(!group.rows.has(record.position))group.rows.set(record.position,[]);
    if(['INPUT','TEXTAREA','SELECT'].includes(control.tag) || control.popup || control.editable)group.rows.get(record.position).push(control);
  }
  const result=new Map();
  for(const [scope,group] of groups){
    const order=Array.from({length:group.count},(_,index)=>identifyExistingRow(group.rows.get(index+1)||[],group.planned,profile,completed));
    const mismatch=order.some((identity,index)=>identity!==undefined && identity!==index);
    const identified=order.filter(Number.isInteger);
    const duplicate=new Set(identified).size!==identified.length;
    const complete=order.length===group.planned.length && order.length===identified.length && !duplicate;
    // A partially populated section may already contain only an older
    // record. Move a demonstrably empty slot, never an unidentified row.
    const reorderable=!duplicate && order.length<=group.planned.length && order.every((identity,index)=>{
      if(Number.isInteger(identity))return true;
      const fields=group.rows.get(index+1);
      return identity===undefined && fields?.length && fields.some(field=>recordName.test(field.name)) &&
        fields.every(field=>['checkbox','radio'].includes(field.role)?!field.checked:!readValue(field));
    });
    result.set(scope,{category:group.category,order,complete,reorderable,needsOrder:mismatch || duplicate});
  }
  return result;
}
