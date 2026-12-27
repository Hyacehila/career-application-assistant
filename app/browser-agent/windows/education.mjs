import { UserError } from './user-error.mjs';

// One fact per education record. Keep global education separate from the
// records, even when several records have the same institution or major.
const clean=text=>String(text??'').normalize('NFKC').toLowerCase().trim()
  .replace(/^[*✱\s]+|[*✱\s:]+$/gu,'').replace(/\s+/gu,' ');
const combined=['学历/学位','学位/学历','学历学位','学位学历','学历(学位)','学位(学历)','学历及学位','学历与学位'];
const labels=['学历','学位','学历层次','学位层次','学历级别','学位级别',...combined];
export const educationLabels=[...labels,...labels.map(label=>'最高'+label),
  'degree','highest degree','education level','highest education','highest level of education'];
const labelOf=control=>clean(control.choiceGroup?.label || control.groupLabel || control.owner || control.name)
  .replace(/\s*([/()])\s*/gu,'$1');
export const asksEducationLevel=control=>educationLabels.includes(labelOf(control));
export const distinctEducationQuestions=(left,right)=>asksEducationLevel(left) && asksEducationLevel(right) &&
  labelOf(left)!==labelOf(right) && left.role!=='option' && right.role!=='option';

const levels=new Map([
  ['学士',['本科','大学本科','本科学历','学士','学士学位']],
  ['硕士',['研究生','研究生学历','硕士研究生','硕士研究生学历','硕士','硕士学位']],
  ['博士',['博士研究生','博士研究生学历','博士','博士学位']],
].flatMap(([level,values])=>values.map(value=>[value,level])));
const academic=/^(哲学|经济学|法学|教育学|文学|历史学|理学|工学|农学|医学|军事学|管理学|艺术学)\s*(学士|硕士|博士)(?:学位)?$/u;
function qualification(value){
  const text=clean(value);
  const match=academic.exec(text);
  if(match)return {level:match[2],discipline:match[1]};
  const pair=/^([^/()]+?)\s*(?:\/\s*([^/()]+)|\(([^/()]+)\))$/u.exec(text);
  const level=levels.get(pair?pair[1].trim():text);
  if(level && (!pair || level===levels.get((pair[2] || pair[3]).trim())))return {level};
}

export function sameEducationLevel(option,fact){
  const shown=qualification(option),actual=qualification(fact);
  // A generic answer cannot supply a discipline absent from the profile.
  return Boolean(shown && shown.level===actual?.level && (!shown.discipline || shown.discipline===actual.discipline));
}

export function educationInput(control,value){
  const fact=qualification(value);
  if(!fact)return value;
  const label=labelOf(control);
  if(/^(?:最高)?学历(?:层次|级别)?$/u.test(label))
    return {学士:'本科',硕士:'研究生',博士:'博士研究生'}[fact.level];
  if(/^(?:最高)?学位(?:层次|级别)?$/u.test(label) && !fact.discipline)return fact.level;
  return value;
}

function educationKey(key){
  if(key==='degree')return key;
  const match=/^label:(?:(.+)\[(\d+)\]\.)?(.+)$/u.exec(key);
  if(!match || !asksEducationLevel({name:match[3]}))return;
  if(!match[1] || match[2]==='0')return 'degree';
  if(match[1]==='教育经历')return 'label:教育经历['+match[2]+'].学历';
}

export function normalizeEducation(profile,{editable=false}={}){
  // Preserve the source order for undated records and ties, even when a
  // record starts with an alias and the canonical key occurs much later.
  const entries=new Map(),groups=new Map();
  for(const key of Object.keys(profile)){
    entries.set(key,[key,profile[key]]);
    const canonical=educationKey(key);
    if(!canonical)continue;
    if(!groups.has(canonical))groups.set(canonical,[]);
    groups.get(canonical).push(key);
  }
  for(const [canonical,keys] of groups){
    let value=profile[canonical],conflict=false;
    for(const key of keys){
      const next=profile[key];
      if(!clean(next) || clean(next)===clean(value) || sameEducationLevel(next,value))continue;
      if(!clean(value) || sameEducationLevel(value,next))value=next;
      else {conflict=true;break;}
    }
    if(conflict){
      // Leave both original fields editable until the user resolves them.
      if(editable)continue;
      throw new UserError('同一条记录中的学历与学位不一致，请核对后保留一个答案。');
    }
    if(clean(value))entries.set(keys[0],[canonical,value]);
    else entries.delete(keys[0]);
    for(const key of keys.slice(1))entries.delete(key);
  }
  return Object.fromEntries(entries.values());
}
