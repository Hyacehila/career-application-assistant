export function sameJob(original, next) {
  const from=new URL(original), to=new URL(next);
  if(to.protocol!=='https:' || from.origin!==to.origin || to.username || to.password)return false;
  if(from.href===to.href)return true;
  function identity(url){
    const route=url.hash.startsWith('#/')?new URL(url.hash.slice(1),url.origin):url;
    if(route.origin!==url.origin || route.searchParams.getAll('jobId').length>1)return;
    const match=route.pathname.match(/^(.*?)\/(?:jobs?|positions?|postings?|apply|application)\/([\w-]+)(?:\/(?:apply|application))?\/?$/i);
    const id=route.searchParams.get('jobId');
    if(match && id && id!==match[2])return;
    const params=new URLSearchParams(route.search);
    params.delete('jobId');params.sort();
    const scope=JSON.stringify([route===url?null:url.pathname+url.search,params.toString(),route===url?url.hash:'']);
    if(match)return [scope,match[1],match[2]];
    if(id)return [scope,route.pathname.replace(/\/(?:apply|application|detail)\/?$/i,''),id];
  }
  const a=identity(from), b=identity(to);
  return !!a && !!b && a.every((value,index)=>value===b[index]);
}

// Runs in the bound tab. Read only visible recruitment headers, never a
// candidate's employer, preferred position or other editable form contents.
export function readJobHeader(expectedUrl){
  if(location.href!==expectedUrl)return {};
  const unique=(selector,attribute)=>{
    const names=new Set();
    for(const node of document.querySelectorAll(selector)){
      if(node.closest('label,fieldset,dialog,[role=dialog],[contenteditable=true],[aria-hidden=true],[class*="apply-field"],[class*="experience" i],[class*="recommend" i],[class*="work-history" i]') ||
        node.closest('form,[role=form],[class*="resume" i],[class*="profile" i]') && !node.closest(header) ||
        node.querySelector('input,textarea,select,[contenteditable=true],[role=textbox]') ||
        !node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) || !node.getClientRects().length)continue;
      const name=(attribute?node.getAttribute(attribute):node.innerText)?.trim().replace(/\s+/gu,' ');
      if(name && name.length<=96)names.add(name);
      if(names.size>1)return;
    }
    return names.values().next().value;
  };
  const header='.job-form__title,header,[class*="job-head" i],[class*="jobHeader"],[class*="position-header" i],[class*="job-detail" i]';
  const company='[class*="company-name" i],[class*="companyName" i],[class*="company_name" i],[itemprop=hiringOrganization] [itemprop=name]';
  const position='[class*="job-title" i],[class*="jobTitle" i],[class*="job_name" i],[class*="job-name" i],[class*="position-title" i],[class*="positionName" i],[class*="position-name" i],[class*="job-info" i] > [class^="title"],[itemprop=title]';
  return {
    company:unique(':is('+header+') :is('+company+')') || unique(company) ||
      unique('header img[alt][class*="logo" i],header [class*="logo" i] img[alt]','alt'),
    position:unique(':is('+header+') :is('+position+')') || unique(position),
    heading:unique('h1,[role=heading][aria-level="1"]'),
    title:document.title.slice(0,160),
  };
}

// These strings are local display metadata only. A generic title or opaque
// link is less useful than the host name, which the workbench can always show.
export function jobIdentity(header){
  const generic=/^(?:(?:校园|社会|实习|人才|在线|应届生)?招聘(?:官网|网站|系统|首页)?|申请(?:职位|岗位|表|信息|详情)?|(?:职位|岗位)(?:申请|详情|信息|名称)?|投递(?:简历|申请)?|个人(?:信息|资料)|(?:编辑|填写|我的|在线)?简历(?:填写)?|登录|首页|加载中|logo|jobs?|careers?|application(?: form)?|apply(?: now)?|job (?:application|details)|sign in|login|loading|moka)$/iu;
  const role=/工程师|经理|设计师|专员|研究员|实习生|分析师|开发|数据科学|产品|运营|顾问|助理|管培生|技术岗|研发|算法|engineer|developer|analyst|designer|manager|intern|scientist|specialist/iu;
  const clean=(value,prefix)=>{
    const text=String(value||'').replace(prefix,'').trim().replace(/\s+/gu,' ');
    if(text.length<2 || text.length>80 || !/\p{L}/u.test(text) || generic.test(text.replace(/[.…]+$/u,'')) ||
      /[@<>\\\u0000-\u001f\u202a-\u202e\u2066-\u2069]|https?:|www\.|[?&]\w+=|\d{7}|[a-f\d]{8}-[a-f\d-]{20}|^[a-f\d]{12,}$|(?:\d[ ().+-]*){9}|验证码|手机号|邮箱|证件|身份证|候选人|欢迎回来|退出登录|完善资料|请填写|提交申请|隐私政策|登录验证|教育经历|工作经历|实习经历|自我评价|期望职位|意向岗位|最近公司/iu.test(text))return;
    return text;
  };
  const companyName=text=>clean(text,/^(?:招聘单位|公司名称|招聘公司|公司|company)\s*[:：]\s*/iu);
  const jobName=text=>clean(text,/^(?:(?:正在|您正在)?(?:申请|应聘|投递)?(?:职位|岗位)(?:名称)?|position|job title)\s*[:：]\s*/iu);
  const parts=String(header.title||'').split(/\s*[|｜_–—]\s*|\s+-\s+|(?<=\p{Script=Han})-(?=\p{Script=Han})|-(?=(?:校园|社会|人才|实习)?招聘)/u).map(t=>t.trim()).filter(Boolean);
  const roles=parts.filter(t=>role.test(t) && jobName(t));
  const job=roles.length===1?roles[0]:undefined;
  const brand=parts.find((t,i)=>t!==job && !role.test(t) && companyName(t) &&
    (/公司$|集团$|科技$|股份$|Inc\.?$|Ltd\.?$/iu.test(t) || /^(?:校园|社会|人才|实习)?招聘|^careers?$/iu.test(parts[i+1]||'')));
  const company=companyName(header.company) || companyName(brand);
  const position=jobName(header.position) || (role.test(header.heading)?jobName(header.heading):undefined) || jobName(job);
  return {...(company?{company}:{}),...(position && position!==company?{position}:{})};
}
