const normalize=label=>String(label??'').normalize('NFKC').trim().replace(/^[*✱\s]+|[*✱:\s]+$/gu,'')
  .replace(/\s+/gu,' ').replace(/\s*\/\s*/gu,'/').toLowerCase();

const aliases=new Map([
  ['name',['姓名','候选人姓名','申请人姓名','本人姓名','中文姓名','name','full name','candidate name','applicant name','chinese name']],
  ['label:姓',['姓','姓氏']],
  ['label:名',['名','名字']],
  ['label:英文姓名',['英文姓名','英文全名','english name']],
  ['phone',['手机号码','手机号','手机','联系电话','联系手机','手机号码（本人）','个人手机','电话号码','telephone number','mobile number','mobile phone','phone number','contact phone','phone']],
  ['email',['电子邮箱','联系邮箱','电子邮件','电子邮件地址','邮箱','邮箱地址','email','email address','personal email','e-mail']],
  ['label:领英链接',['添加领英简历','领英链接','领英','linkedin','linkedin url']],
  ['label:邮政编码',['邮政编码','邮编']],
  ['label:国家 / 地区',['国家 / 地区']],
  ['location',['现居地','当前所在地','目前所在地','当前居住地','current location','current city']],
  ['label:家庭住址',['家庭住址','家庭地址','现家庭住址','现居地/现家庭住址','home address']],
  ['label:籍贯',['籍贯','户籍地','户籍所在地','户口所在地','籍贯/户籍地','户籍地/籍贯']],
  ['label:通讯地址',['通讯地址','通信地址','联系地址','邮寄地址','mailing address','postal address','correspondence address']],
  ['label:出生日期',['出生日期','出生日期 (年龄)','出生日期(年龄)','出生年月日','出生日','date of birth','birth date','birthday','dob']],
  ['label:证件号码',['证件号码','证件编号','证件号','document number','id number','identification number']],
  ['label:身份证号码',['身份证号码','身份证号','身份证编号','national id number']],
  ['label:护照号码',['护照号码','护照编号','护照号','passport number']],
  ['label:证件类型',['证件类型','证件类别','document type','id type']],
  ['label:紧急联系人',['紧急联系人','紧急联系人姓名','emergency contact name']],
  ['label:紧急联系人电话',['紧急联系人电话','紧急联系人手机','紧急联系电话','emergency contact phone']],
  ['label:紧急联系人邮箱',['紧急联系人邮箱','emergency contact email']],
  ['label:紧急联系人关系',['紧急联系人关系','与紧急联系人关系','emergency contact relationship']],
].flatMap(([key,labels])=>labels.map(label=>[normalize(label),key])));

const sensitive=/姓名|(?:联系|移动|紧急)电话|手机|邮箱|电子邮件|身份证|护照|证件|社保|出生|家庭地址|邮寄地址|通讯地址|通信地址|联系地址|住址|紧急联系人|(?:^|\b)(?:e-?mail|mobile|telephone|(?:phone|passport|id|social security) number|date of birth|home address|emergency contact)(?:\b|$)/iu;

export function personalFieldKey(label){
  const plain=normalize(label);
  const basic=aliases.get(plain);
  if(basic)return basic;
  const parts=plain.split(/\s*[\/|()]\s*/u).filter(Boolean);
  const first=aliases.get(parts[0]);
  if(parts.length>1 && first && parts.every(part=>aliases.get(part)===first))return first;
}

export function isPersonalFact(key){
  if(['name','phone','email','location'].includes(key))return true;
  if(!String(key).startsWith('label:'))return false;
  const label=key.slice(6).replace(/^.+\[\d+\]\./u,'');
  return Boolean(personalFieldKey(label) || sensitive.test(label));
}

// Explicit third-party headings veto an applicant match, even when a
// planner suggests one. Less familiar headings are assessed in context.
export function foreignContext(control){
  return /紧急联系人|推荐人|导师|家属|家人|父亲|母亲|父母|亲属|家庭成员|配偶|监护人|证明人|\b(?:emergency contact|references?|referee|guardian|parents?|mother|father|spouse)\b/iu
    .test([control.heading,...(control.titles||[])].join(' '));
}

export function foreignAddress(control){
  return /学校|院校|雇主|单位地址|公司地址|工作地|工作地址|意向|面试|\b(?:school|university|employer|work location|preferred location)\b/iu
    .test([control.heading,...(control.titles||[])].join(' '));
}

export function personalDestination(control){
  if(control.contextBlocked)return {protected:true,ambiguous:true};
  if(control.dialCodeControl)return {protected:true,ambiguous:true};
  if(!control.popup && ['option','button','link','DisclosureTriangle'].includes(control.role) && !control.editable)return {protected:false};
  const visibleSelection=control.popup&&normalize(control.selectedText);
  const floating=[control.name,control.explicitLabel].map(normalize).filter(label=>label!==visibleSelection);
  const labels=[...new Set([...floating,control.caption,...(control.associatedLabels||[])].map(normalize).filter(Boolean))];
  const mapped=labels.map(personalFieldKey).filter(Boolean);
  const uncertain=labels.some(label=>!personalFieldKey(label) && sensitive.test(label));
  let key=mapped[0];
  if(mapped.some(value=>value!==key) || key && uncertain)return {protected:true,ambiguous:true};
  if(control.type==='email' && key && !['email','label:紧急联系人邮箱'].includes(key))return {protected:true,ambiguous:true};
  const context=normalize(control.heading);
  if(['label:邮政编码','label:国家 / 地区'].includes(key) && (foreignAddress(control) || foreignContext(control)))
    return {protected:true,ambiguous:true};
  if(['label:姓','label:名'].includes(key) && (!control.pairedName || control.record?.position || foreignContext(control)))
    return {protected:true,ambiguous:true};
  if(key==='label:领英链接' && (control.href || !['text','url'].includes(control.type)))
    return {protected:true,ambiguous:true};
  if(['name','phone','email'].includes(key) && /^(紧急联系人(?:信息|资料)?|emergency contact)$/iu.test(context)){
    key={name:'label:紧急联系人',phone:'label:紧急联系人电话',email:'label:紧急联系人邮箱'}[key];
  }else if(['name','phone','email'].includes(key) && foreignContext(control)){
    return {protected:true,ambiguous:true};
  }
  return {key,protected:Boolean(key || uncertain || ['email','tel'].includes(control.type))};
}

export function personalProfileKeys(profile,key){
  if(!key)return [];
  return Object.keys(profile).filter(candidate=>(candidate===key ||
    candidate.startsWith('label:') && personalFieldKey(candidate.slice(6).replace(/^.+\[0\]\./u,''))===key) &&
    (key!=='label:领英链接' || /^https:\/\/(?:[\w-]+\.)*linkedin\.com\/in\/[^\s/?#]+\/?(?:[?#]\S*)?$/iu.test(profile[candidate])));
}

// Derive only a unique boundary. Do not assume the first character of a
// three- or four-character name is the surname. Never write these back.
export function splitNameFacts(profile){
  const values=key=>[...new Set(personalProfileKeys(profile,key).map(k=>profile[k]?.trim()).filter(Boolean))];
  const surname=values('label:姓'),given=values('label:名'),names=values('name');
  if([surname,given,names].some(group=>group.length>1))return null;
  const full=names[0] || '',family=surname[0],first=given[0];
  if(!full)return {};
  const compact=full.replace(/\s+/gu,'');
  const parts=full.match(/^(\p{Script=Han}+)\s+(\p{Script=Han}+)$/u) || full.match(/^(\p{Script=Han})(\p{Script=Han})$/u);
  if(parts && (family && family!==parts[1] || first && first!==parts[2]))return null;
  if(family && first){
    const joined=(family+first).replace(/\s+/gu,'');
    return joined===compact || !/^\p{Script=Han}+$/u.test(compact) &&
      (first+family).replace(/\s+/gu,'')===compact?{}:null;
  }
  if(!/^\p{Script=Han}+$/u.test(compact))return {};
  if(family)return compact.startsWith(family) && compact!==family?{'label:名':compact.slice(family.length)}:null;
  if(first)return compact.endsWith(first) && compact!==first?{'label:姓':compact.slice(0,-first.length)}:null;
  return parts?{'label:姓':parts[1],'label:名':parts[2]}:{};
}

export function isPhoneField(control){
  return ['phone','label:紧急联系人电话'].includes(personalDestination(control).key);
}

// A separately selected country code and the subscriber number share one
// fact. Do not strip an arbitrary leading 86 or guess the code of a landline.
const compactPhone=value=>String(value??'').normalize('NFKC').replace(/[\s()–—-]/gu,'');
const cnMobile=/^(?:(?:\+|00)?86)?(1[3-9]\d{9})$/u;
export function incompatiblePhoneCode(control,fact){
  if(!control.dialCode || !isPhoneField(control))return false;
  const number=compactPhone(fact);
  if(cnMobile.test(number))return control.dialCode!=='+86';
  return /^(?:\+|00)[1-9]/u.test(number) && !number.replace(/^00/u,'+').startsWith(control.dialCode);
}
export function phoneInputValue(control,value){
  const number=compactPhone(value);
  const mobile=cnMobile.exec(number)?.[1];
  if(mobile){
    if(control.dialCode==='+86' || control.maxLength===11 || number===mobile)return mobile;
    return '+86'+mobile;
  }
  const international=number.replace(/^00/u,'+');
  if(control.dialCode && international.startsWith(control.dialCode) && /^\+\d{7,15}$/u.test(international))
    return international.slice(control.dialCode.length);
  return value;
}
export function samePhone(control,actual,wanted){
  if(incompatiblePhoneCode(control,wanted))return false;
  const a=compactPhone(actual),b=compactPhone(wanted);
  if(!/^\+?\d{7,18}$/u.test(a) || !/^\+?\d{7,18}$/u.test(b))return false;
  if(a===b)return true;
  const local=cnMobile.exec(a)?.[1];
  return Boolean(local && local===cnMobile.exec(b)?.[1]);
}

// Local equality is the fast path. For a less familiar presentation, ask
// about the separators, never the underlying name, number or address. A
// changed character, masked digit or ambiguous destination is not eligible.
export function prefillComparison(control,expected){
  const {key,ambiguous}=personalDestination(control);
  if(!key || ambiguous || control.expanded==='true')return;
  const text=value=>String(value??'').normalize('NFKC').trim().toLowerCase();
  const page=text(control.selectedText || control.value);
  const profile=text(expected);
  if(!page || !profile || page===profile || Math.max(page.length,profile.length)>180)return;
  const phone=isPhoneField(control);
  const name=['name','label:英文姓名','label:紧急联系人'].includes(key);
  const address=['location','label:通讯地址','label:家庭住址','label:籍贯'].includes(key);
  if(!phone && !name && !address && !['label:身份证号码','label:证件号码','label:护照号码'].includes(key))return;
  const separators=phone?/[\s().·–—-]/gu:address?/[\s,、/，]/gu:/\s/gu;
  const compact=text=>text.replace(separators,'');
  if(phone){
    if(!samePhone(control,compact(page),compact(profile)))return;
  }else if(!/^[\p{L}\p{N}]+$/u.test(compact(profile)) || compact(page)!==compact(profile))return;
  const pattern=text=>text.replace(/[\p{L}\p{N}]/gu,'•');
  return {field:phone?'phone':name?'name':address?'address':'document',
    pageFormat:pattern(page),profileFormat:pattern(profile),sameContentInOrder:true,
    ...(phone?{separateDialCode:Boolean(control.dialCode)}:{})};
}
