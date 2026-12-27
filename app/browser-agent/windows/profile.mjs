import { normalizeEducation,asksEducationLevel } from './education.mjs';
import { experiencePlan } from './experiences.mjs';
import { matches,normal,globalLabel,recordKey,retired } from './profile-schema.mjs';
import { UserError } from './user-error.mjs';

const topFields={school:'学校名称',degree:'学历',major:'专业'};
const originKey='label:籍贯';

export function educationRows(profile){
  return experiencePlan(profile).find(group=>group.category==='教育经历')?.rows || [];
}

export function originEntries(profile){
  return Object.entries(profile).filter(([key,value])=>value && matches('籍贯',globalLabel(key)));
}

function mergeOrigin(profile,editable){
  const entries=originEntries(profile);
  if(!entries.length)return;
  // "湖北武汉" and "湖北省武汉市" describe the same place. Keep the most detailed
  // original spelling, never synthesize an address from separate values.
  const compact=value=>normal(value).replace(/[省市/，,、.-]/gu,'');
  const ordered=entries.map(([,value])=>value).sort((a,b)=>compact(b).length-compact(a).length || b.length-a.length);
  const longest=compact(ordered[0]);
  if(!ordered.every(value=>{
    const place=compact(value);
    return longest===place || place.length>=2 && longest.startsWith(place);
  })){
    if(editable)return;
    throw new UserError('原资料里的户籍地与籍贯不同，请在“基本信息”中选定一个值。');
  }
  for(const [key] of entries)delete profile[key];
  profile[originKey]=ordered[0];
}

function topField(key){
  if(Object.hasOwn(topFields,key))return key;
  const name=globalLabel(key);
  if(asksEducationLevel({name}))return 'degree';
  if(matches('学校名称',name))return 'school';
  if(matches('专业',name))return 'major';
}

// Field IDs are stable so the editor and an in-progress task never exchange
// two records. Their display order and the derived answers share one plan.
export function orderedProfile(profile){
  const rows=educationRows(profile);
  if(rows.length<2)return profile;
  const keys=new Set(rows.flat());
  const result=Object.create(null);
  let inserted=false;
  for(const [key,value] of Object.entries(profile)){
    if(!keys.has(key))result[key]=value;
    else if(!inserted){
      inserted=true;
      for(const field of keys)result[field]=profile[field];
    }
  }
  return result;
}

export function normalizeProfile(input,{editable=false,forFilling=false}={}){
  const selected={...input};
  for(const key of Object.keys(selected)){
    const name=recordKey.exec(key)?.[3] || globalLabel(key);
    if(retired(name))delete selected[key];
  }
  mergeOrigin(selected,editable);
  const rows=educationRows(selected);
  if(rows.length)for(const key of Object.keys(selected))if(topField(key))delete selected[key];
  const result=normalizeEducation(selected,{editable});
  if(!rows.length && !forFilling){
    // A pre-0.6.2 profile may contain only the old, single-school fields.
    // Promote those into a real record once, without inventing any dates.
    for(const [key,value] of Object.entries(result)){
      const field=topField(key);
      if(!field)continue;
      delete result[key];
      if(!value)continue;
      const primary='label:教育经历[1].'+topFields[field];
      if(!result[primary])result[primary]=value;
      else if(result[primary]!==value){
        // Keep conflicting legacy aliases accessible in the same row until
        // the user resolves them. A subsequent save checks them again.
        const alias=key==='degree'?'学位':globalLabel(key);
        result['label:教育经历[1].'+alias]=value;
      }
    }
    if(result.education)result['label:教育经历[1].补充说明']=result.education;
  }
  if(!forFilling || rows.length)delete result.education;
  const sorted=orderedProfile(result);
  if(forFilling && rows.length){
    for(const key of educationRows(sorted)[0]){
      const name=recordKey.exec(key)[3];
      for(const [field,title] of Object.entries(topFields)){
        if(matches(title,name))sorted[field]=sorted[key];
      }
    }
  }
  return sorted;
}
