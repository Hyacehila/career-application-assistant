import { mainlandCities } from './mainland-cities.mjs';

const compact=text=>String(text??'').normalize('NFKC').trim().replace(/\s+/gu,'').toLowerCase();
const locations=/^(?:工作地点|工作城市|意向工作地点|意向(?:工作)?城市|期望工作(?:地点|城市)|可接受工作城市|面试地点|面试城市|preferred(?:work)?location|interviewcity)$/iu;
const sources=/^(?:(?:招聘|投递|申请)(?:信息)?(?:来源|渠道)|(?:获悉|了解)(?:招聘)?信息渠道|(?:你|您)?(?:是)?通过(?:什么|何种|哪个|哪些)渠道(?:了解|获悉)[\p{L}\p{N}·（）()\-]{2,30}\??|application(?:source|channel)|howdidyouhearaboutus\??)$/iu;
const official=/^(?:官方网站|公司官网|官网|官方招聘(?:网站|平台)?|公司招聘官网|企业官网|officialwebsite|companywebsite|companycareerssite)$/iu;
const officialAccount=/^(?:公司|企业)?官方招聘号$/u;
const other=/^(?:其他|其它|其他渠道|其它渠道|其他来源|其它来源|other|others|othersource)$/iu;
const unrestricted=/^(?:全国|不限|全国不限|全国各地|全国均可|地点不限|城市不限|anycity|anylocation|nationwide)$/iu;
const online=/^(?:线上|线上面试|在线(?:面试)?|视频面试|远程(?:面试)?|online(?:interview)?|virtual(?:interview)?)$/iu;

export function defaultChoiceKind(label){
  const name=compact(label).replace(/[:：*＊]+$/u,'');
  if(sources.test(name))return 'source';
  if(locations.test(name))return 'location';
  if(/^(?:面试方式|面试形式|interviewmode|interviewformat)$/iu.test(name))return 'interview';
}

function cityName(label){
  return compact(label).replace(/^(?:中国大陆|中国)[/·、-]*/u,'').replace(/市$/u,'');
}

export function defaultChoiceLabels(kind,labels,multiple){
  if(!['source','location','interview'].includes(kind))return [];
  const first=pattern=>labels.find(label=>pattern.test(compact(label)));
  const direct=kind==='source'?first(official)||first(officialAccount)||first(other):kind==='interview'?first(online):first(unrestricted);
  if(direct)return [direct];
  if(kind!=='location')return [];
  const mainland=labels.filter(label=>mainlandCities.has(cityName(label)));
  if(multiple)return mainland;
  const city=mainland.find(label=>cityName(label)==='上海') || mainland[0];
  return city?[city]:[];
}

export function sameDefaultChoice(kind,actual,expected){
  if(!actual || !expected)return false;
  const left=compact(actual),right=compact(expected);
  if(left===right)return true;
  if(kind==='location')return unrestricted.test(left) && unrestricted.test(right) ||
    cityName(left)===cityName(right) && mainlandCities.has(cityName(left));
  if(kind==='source')return official.test(left) && official.test(right) || other.test(left) && other.test(right);
  return kind==='interview' && online.test(left) && online.test(right);
}
