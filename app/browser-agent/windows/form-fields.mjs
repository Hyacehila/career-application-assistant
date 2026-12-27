import { recordDateSource } from './experiences.mjs';
import { asksEducationLevel, educationLabels } from './education.mjs';

const clean=label=>String(label??'').normalize('NFKC').trim()
  .replace(/^[*＊✱\s]+|[*＊✱\s:]+$/gu,'').replace(/\s+/gu,' ').toLowerCase();
const standard=new Map([
  ['city',['意向城市','意向工作城市','期望工作城市','preferred city']],
  ['available',['可到岗日期','到岗日期','可入职日期','可到岗时间','入职时间','可到岗时间/意愿实习日期','available date','earliest start date']],
  ['degree',educationLabels],
  ['school',['学校','院校','学校名称','院校名称','毕业院校','school name','university name']],
  ['major',['专业','所学专业','专业名称','major']],
  ['label:籍贯',['籍贯','户籍地','户籍所在地','户口所在地','籍贯/户籍地','户籍地/籍贯']],
  ['label:身高',['身高','身高(cm)','身高(厘米)']],
  ['label:体重',['体重','体重(kg)','体重(公斤)']],
  ['label:期望岗位',['期望岗位','意向岗位','期望职位','意向职位','求职意向岗位','desired position','preferred position']],
  ['summary',['个人简介','自我介绍','个人介绍','个人概述','personal summary','about me']],
  ['projects',['项目简介','项目概述','项目经历','project summary']],
  ['education',['教育概述','教育经历','教育背景','education summary']],
  ['experience',['实习概述','实习经历','实习经验','internship summary']],
  ['reassignment',['是否接受调剂','是否接受岗位调剂','是否愿意接受岗位调剂']],
  ['wechat',['微信','微信号','微信账号','wechat id']],
]);
export const standardFacts=new Map([...standard].flatMap(([key,labels])=>labels.map(label=>[clean(label),key])));
const globalKey=/^label:(?:.+\[0\]\.)?(.+)$/u;
export function globalFieldKeys(profile,label){
  const name=clean(label);
  if(!name)return [];
  const canonical=asksEducationLevel({name})?'degree':standardFacts.get(name);
  const keys=Object.keys(profile).filter(key=>{
    if(!profile[key]?.trim())return false;
    if(canonical && key===canonical)return true;
    if(!key.startsWith('label:') || /^label:.+\[[1-9]\d*\]\./u.test(key))return false;
    const field=clean(globalKey.exec(key)?.[1]);
    return field===name || Boolean(canonical && standardFacts.get(field)===canonical);
  });
  const values=new Set(keys.map(key=>profile[key].normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase()));
  return values.size===1?[keys.includes(canonical)?canonical:keys[0]]:keys;
}

const truth=/^(?:我|本人)?(?:确认|声明|保证)(?:本次|上述|以上|所填|填写的|所填写的|所提供的|本次填写的|上述填写的|以上填写的)(?:申请|简历|个人|申请表)?(?:信息|资料|内容)(?:均为|均|是)?真实(?:、?准确)?[。.]?$/u;
const sensitiveConsent=/同意|授权|知悉|协议|隐私|声明|承诺|保证|确认|核验|调查|核查|委托|订阅|营销|推广|人才[库池]|共享|推送|第三方|许可|条款|consent|accept|privacy|terms|agreement|confirm|marketing|subscribe|background check|verify information/iu;
const affirmative=/^(?:是|有|勾选|已确认|确认|同意|yes|true)$/iu;
export const truthKey='label:资料真实性声明';
export function checkPermission(target,experience,profile){
  if(target.role!=='checkbox' && target.role!=='radio')return;
  if(target.privacyReview)return {restricted:true};
  const name=clean(target.name);
  const metadata=[target.choiceGroup?.label,target.warning,target.label,target.explicitLabel,target.checkContext].map(clean).filter(Boolean);
  // An instruction to start entering a section is allowed only with its own
  // explicit answer. Any additional consent or link still needs human review.
  if(target.role==='checkbox' && target.required && !target.choiceGroup && !target.checkHasLink &&
    /^(?:我)?确认开始填写$/u.test(name) && metadata.some(label=>/教育(?:信息|经历|背景)/u.test(label)) &&
    metadata.every(label=>!sensitiveConsent.test(label.replaceAll(name,'')) &&
      !/责任|真实|属实|自愿|共享|收集|处理|签署|阅读|通知|更新简历/u.test(label))){
    const matches=globalFieldKeys(profile,name);
    return {restricted:true,key:matches.length===1 && affirmative.test(profile[matches[0]])?matches[0]:undefined};
  }
  if(target.role==='checkbox' && truth.test(name)){
    const allowed=target.required && !target.choiceGroup && !target.checkHasLink &&
      metadata.every(label=>!sensitiveConsent.test(label.replace(name,'')) && (!truth.test(label)||label===name)) &&
      !/附带|额外|并且|同时|及其他|且同意|以及|法律责任|违约|保证金/u.test(metadata.join(' '));
    return {restricted:true,key:allowed && affirmative.test(profile[truthKey]||'')?truthKey:undefined};
  }
  if(sensitiveConsent.test([name,...metadata].join(' ')))return {restricted:true};
  if(target.role!=='checkbox' || target.choiceGroup)return;
  if(experience && /^(?:至今|目前在职|目前在读|仍在读|currently enrolled|present)$/iu.test(name)){
    const end=recordDateSource(experience,'end',profile);
    return {restricted:true,key:end?.value==='至今'?end.key:undefined,conflict:end?.conflict};
  }
  if(!experience){
    const matches=globalFieldKeys(profile,name);
    if(matches.length===1 && affirmative.test(profile[matches[0]]))return {restricted:true,key:matches[0]};
  }
}

export function fieldSatisfied(control,controls){
  if(['checkbox','radio'].includes(control.role) && Number.isInteger(control.groupPosition)){
    const peers=controls.filter(other=>other.role===control.role && other.groupPosition===control.groupPosition);
    if(control.role==='radio' || control.groupRequired && !control.individuallyRequired)return peers.some(other=>other.hasValue);
  }
  return control.hasValue;
}

const displayLabel=value=>/^[\p{L}][\p{L}\p{M}\p{N} .*＊、（）()\/:：?？\-]{0,55}$/u.test(value||'') &&
  !/\d{7,}/u.test(value)?value:'';

// Use the same label and grouping for a stopped task and the final review.
// Fields here have already passed labelRedactor. Never copy an answer, option
// list, backend node id or form control into the progress event.
export function reviewItem(field,code,{name,number,required,present}={}){
  const label=displayLabel(name || field.groupLabel || field.name) || (number?'待核对项 '+number:'待核对字段');
  const row=field.experience;
  const section=row?row.category+' '+row.position:displayLabel(field.heading);
  return {label,section:section===label?'':section,code,required:required??Boolean(field.required),
    present:present??Boolean(field.hasValue)};
}

// The planner needs control counts, while the person filling the form sees
// one question for a year/month pair or a four-part start/end date. Collapse
// only complete, uniquely identified sets within the same record.
export function questionProgress(coverage,controls,unscopedUploads=[]){
  let {required,filled}=coverage;
  const dates=new Map();
  for(const field of controls){
    const part=field.dateSegment;
    if(!field.required || !['year','month'].includes(part?.unit) || field.role==='option')continue;
    const key=JSON.stringify([field.heading,field.experience?.category,field.experience?.position,part.label]);
    if(!dates.has(key))dates.set(key,[]);
    dates.get(key).push(field);
  }
  for(const group of dates.values()){
    const parts=group.map(({dateSegment:p})=>p.side+'-'+p.unit).sort().join(',');
    if(!/^(single|start|end)-month,\1-year$|^end-month,end-year,start-month,start-year$/u.test(parts))continue;
    const complete=group.filter(c=>c.hasValue && !c.nativeInvalid && !c.personalConflict && !c.selectionIssue).length;
    required-=group.length-1;
    filled-=complete===group.length?complete-1:complete;
  }
  return {required:required+unscopedUploads.length,filled};
}

// Count a required radio or checkbox group as one question. Only report labels,
// never the answers, and do not include buttons or menu options in the denominator.
export function formCoverage(controls,handled=new Set(),pending=new Set(),review){
  const groups=new Map();
  for(const control of controls){
    if(!control.attachment && !['textbox','combobox','spinbutton','listbox','radio','checkbox','Date','DateTime'].includes(control.role) &&
       !['textarea','month','date','number','tel','email','url','text'].includes(control.type))continue;
    const grouped=['radio','checkbox'].includes(control.role) && Number.isInteger(control.groupPosition) &&
      (control.role==='radio' || !control.individuallyRequired);
    const id=grouped?control.role+'-'+control.groupPosition:control.ref;
    if(!groups.has(id))groups.set(id,[]);
    groups.get(id).push(control);
  }
  let required=0,filled=0,invalid=0;
  const missing=[];
  for(const group of groups.values()){
    const mandatory=group.some(control=>control.required);
    const field=group[0];
    const populated=group.some(control=>control.hasValue);
    const bad=group.some(control=>control.nativeInvalid);
    const conflict=group.some(control=>control.selectionIssue || control.personalConflict);
    const issue=review && group.map(c=>review.issues.get(c.ref)).find(Boolean);
    const unfinished=group.some(c=>pending.has(c.ref));
    if(!mandatory && !(populated && bad) && !conflict && !unfinished && !issue)continue;
    if(mandatory)required++;
    if(mandatory && populated && !bad && !conflict){
      filled++;
      if(!issue && !(review && unfinished))continue;
    }
    if(populated && bad)invalid++;
    if(group.some(control=>handled.has(control.ref)))continue;
    // Retain individual control counts, but give the person one checklist
    // entry for a single year/month question when both parts are missing.
    const part=field.dateSegment;
    const pair=part?.side==='single' && controls.filter(c=>c.dateSegment?.side==='single' &&
      c.dateSegment.label===part.label && c.heading===field.heading && c.role!=='option' &&
      c.experience?.position===field.experience?.position);
    const bothMissing=pair?.length===2 && pair[0].dateSegment.unit!==pair[1].dateSegment.unit &&
      pair.every(c=>c.required && !c.hasValue && !handled.has(c.ref));
    if(bothMissing && part.unit==='month')continue;
    const declaration=['checkbox','radio'].includes(field.role) && !field.actions?.includes('choose');
    const title=field.groupLabel || (bothMissing?field.name.replace(/（年）$/u,'（年月）'):field.name);
    // A form label may start with an affirmative word also used as a
    // profile answer. Show the remaining question, never restore that value.
    const question=declaration?title?.replace(/^\[local value\]\s*(?=\p{L}{2})/u,''):title;
    const prefix=field.experience?field.experience.category+' '+field.experience.position+' · ':'';
    const name=displayLabel(question) || '待核对项 '+(missing.length+1);
    missing.push(prefix+name);
    if(review){
      const code=group.some(c=>c.phoneCodeConflict)?'PHONE_PREFIX_CONFLICT':
        group.some(c=>c.personalConflict)?'SENSITIVE_VALUE_CONFLICT':
        populated && bad?'FORM_VALIDATION':group.find(c=>c.selectionIssue)?.selectionIssue || issue ||
        (field.unclassified?'UNMAPPED_SECTION':declaration?'DECLARATION_REVIEW':field.attachment?'ATTACHMENT_REVIEW':
          unfinished?'UNFINISHED_FACT':'MISSING_VALUE');
      const caption=declaration && review.captions.get(field.ref);
      const item=reviewItem(field,code,{name:displayLabel(caption)||name,present:populated,required:mandatory});
      if(caption && item.label!==name)item.option=name;
      review.items.push(item);
    }
  }
  return {required,filled,invalid,missing};
}
