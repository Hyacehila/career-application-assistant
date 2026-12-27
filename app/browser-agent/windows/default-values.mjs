import { dateInputValue } from './choices.mjs';
import { personalProfileKeys } from './personal-fields.mjs';

const shanghaiCalendar=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
const dayMs=86400000;
const compact=text=>String(text??'').normalize('NFKC').trim().replace(/\s+/gu,'').toLowerCase();
const internshipUnits=[
  [/(?:个月|月数|\(月\)|单位[:：]?月|month)/iu,6,'个月',/^(?:6(?:个?月|months))$/iu],
  [/(?:周数|\(周\)|单位[:：]?周|week)/iu,26,'周',/^(?:26(?:周|weeks))$/iu],
  [/(?:天数|\(天\)|单位[:：]?天|day)/iu,180,'天',/^(?:180(?:天|days))$/iu],
];

export function shanghaiDate(now=new Date()){
  const fields=Object.fromEntries(shanghaiCalendar.formatToParts(now).map(({type,value})=>[type,value]));
  return `${fields.year}-${fields.month}-${fields.day}`;
}

export function defaultValueKind(label){
  const name=compact(label).replace(/^[*✱]+|[:*✱]+$/gu,'');
  if(/^(?:可到岗|到岗|可入职|预计到岗|预计入职|最早到岗|最早入职)(?:日期|时间|月份)$|^(?:available(?:start)?date|startavailability|earlieststartdate)$/iu.test(name))return 'availability';
  if(/^(?:每周(?:最多)?(?:可)?(?:实习|出勤)天数|每周可实习几天|(?:internshipdaysperweek|daysavailableperweek))(?:\([^)]{1,18}\))?$/iu.test(name))return 'weekly';
  if(/^(?:实习(?:总)?(?:周期|时长|期限|时间长度|月数|周数|天数)|(?:可|预计|计划)实习(?:总)?(?:时长|周期|月数|周数|天数)|internshipduration)(?:\([^)]{1,18}\))?$/iu.test(name))return 'duration';
  if(/^(?:期望(?:薪资|工资|月薪|薪酬)(?:范围|区间)?|expected(?:monthly)?(?:salary|pay)|salaryexpectations?)(?:\([^)]{1,24}\))?$/iu.test(name))return 'salary';
  if(/^(?:年龄(?:\(岁\))?|age(?:\(years\))?)$/iu.test(name))return 'age';
}

function dateIndex(value,unit){
  const match=(unit==='month'?/^(\d{4})-(\d{2})$/u:/^(\d{4})-(\d{2})-(\d{2})$/u).exec(value||'');
  if(!match)return;
  const [,year,month,day]=match.map(Number);
  if(year<1000 || month<1 || month>12)return;
  if(unit==='month')return (year-1970)*12+month-1;
  const date=new Date(Date.UTC(year,month-1,day));
  if(date.getUTCDate()===day)return date.getTime()/dayMs;
}

function nextDate(today,control,unit){
  const lower=dateIndex(control.min,unit),upper=dateIndex(control.max,unit);
  const requested=dateIndex(unit==='month'?today.slice(0,7):today,unit);
  const step=control.inputStep==='any'?1:Number(control.inputStep||1);
  if(requested===undefined || !Number.isSafeInteger(step) || step<1)return;
  const base=lower??dateIndex(control.initialValue,unit)??0;
  const earliest=Math.max(requested,lower??requested);
  const chosen=base+Math.ceil((earliest-base)/step)*step;
  if(!Number.isSafeInteger(chosen) || chosen>(upper??Infinity))return;
  if(unit==='month'){
    const year=1970+Math.floor(chosen/12),month=chosen-(year-1970)*12+1;
    return year>=1000 && year<=9999?`${year}-${String(month).padStart(2,'0')}`:undefined;
  }
  const date=new Date(chosen*dayMs);
  if(!Number.isNaN(date.getTime()) && date.getUTCFullYear()<=9999)return date.toISOString().slice(0,10);
}

function validNumber(control,amount){
  const minimum=control.min==null || control.min===''?null:Number(control.min);
  const maximum=control.max==null || control.max===''?null:Number(control.max);
  const base=minimum??Number(control.initialValue||0);
  const step=Number(control.inputStep||1);
  if(amount<(minimum??-Infinity) || amount>(maximum??Infinity))return;
  if(control.inputStep!=='any' && (!Number.isFinite(step) || step<=0 ||
    Math.abs((amount-base)/step-Math.round((amount-base)/step))>1e-9))return;
  return String(amount);
}

function dateOption(label){
  const match=/^(\d{4})(?:年|-)(\d{1,2})(?:(?:月|-)(\d{1,2})(?:日)?|月)?$/u.exec(compact(label));
  if(!match)return;
  const [,year,month,day]=match;
  const value=[year,month.padStart(2,'0'),day?.padStart(2,'0')].filter(Boolean).join('-');
  if(dateIndex(value,day?'date':'month')!==undefined)return value;
}

function defaultSelectValue(kind,control,today,fieldText){
  if(control.type==='select-multiple')return;
  const options=(control.opts||[]).filter((label,_,all)=>all.filter(other=>other===label).length===1);
  if(kind==='availability'){
    const dates=options.map(label=>({label,value:dateOption(label)})).filter(option=>option.value);
    const precision=dates[0]?.value.length;
    if(!precision || dates.some(option=>option.value.length!==precision))return;
    return dates.filter(option=>option.value>=today.slice(0,precision)).sort((a,b)=>a.value.localeCompare(b.value))[0]?.label;
  }
  if(kind==='weekly')return options.find(label=>/^(?:每周)?5(?:天|days)?$/iu.test(compact(label)));
  if(kind==='duration'){
    const specified=internshipUnits.filter(([pattern])=>pattern.test(fieldText));
    if(specified.length>1)return;
    const supported=specified.length?specified:internshipUnits;
    return options.find(label=>supported.some(([,amount,,option])=>option.test(compact(label)) ||
      specified.length===1 && compact(label)===String(amount)));
  }
}

export function defaultFieldValue(kind,control,profile,today){
  const formText=compact([control.name,control.caption,control.placeholder,control.warning].filter(Boolean).join(' '));
  if(control.tag==='SELECT')return defaultSelectValue(kind,control,today,formText);
  if(control.popup || !['text','textarea','number','date','month'].includes(control.type))return;
  const numeric=control.type==='number' || ['numeric','decimal','tel'].includes(control.inputMode);
  if(kind==='availability'){
    if(['date','month'].includes(control.type))return nextDate(today,control,control.type);
    if(!numeric && !control.pattern) return /月份/u.test(control.name)?today.slice(0,7):today;
  }
  if(kind==='salary'){
    if(control.required && !numeric && !control.pattern && ['text','textarea'].includes(control.type) &&
      !/区间|范围|币种|人民币|美元|薪资上限|薪资下限|元|k\b|万元|cny|rmb|usd|[¥$€]|\d/iu.test(formText))return '面议';
  }
  if(kind==='age'){
    const dates=personalProfileKeys(profile,'label:出生日期');
    if(dates.length!==1 || !['text','number'].includes(control.type))return;
    const raw=String(profile[dates[0]]||'').normalize('NFKC').trim();
    if(!/^\d{4}(?:-\d{2}-\d{2}|年\d{1,2}月\d{1,2}日)$/u.test(raw))return;
    const birth=dateInputValue('date',raw);
    if(dateIndex(birth,'date')===undefined || birth>today)return;
    const age=Number(today.slice(0,4))-Number(birth.slice(0,4))-Number(today.slice(5)<birth.slice(5));
    return control.type==='number'?validNumber(control,age):!control.pattern?String(age):undefined;
  }
  if(kind==='duration' || kind==='weekly'){
    if(!['text','textarea','number'].includes(control.type))return;
    const supported=internshipUnits.filter(([pattern])=>pattern.test(formText));
    const unit=kind==='weekly'?[null,5,'天']:supported.length===1?supported[0]:null;
    if(unit)return control.type==='number'?validNumber(control,unit[1]):!control.pattern?(numeric?String(unit[1]):`${unit[1]} ${unit[2]}`):undefined;
    if(kind==='duration' && !numeric && !control.pattern && supported.length===0)return '6 个月（180 天）';
  }
}
