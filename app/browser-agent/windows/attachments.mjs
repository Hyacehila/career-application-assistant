// Runs inside the document. Only read the region belonging to this upload input.
export function attachmentInfo(input) {
  const normalize=text=>(text||'').trim().replace(/[：:*＊\s]/gu,'').toLowerCase();
  const names={
    resume:['简历附件','附件简历','上传简历','个人简历','替换简历','重新上传简历','resume','cv','resume/cv','replaceresume'],
    photo:['证件照','证件照附件','上传证件照','个人证件照'],
    transcript:['成绩单','成绩单附件','上传成绩单','academictranscript'],
    englishResume:['英文简历','英文简历附件','englishresume']
  };
  let region, key, label;
  const namedBy=(input.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>document.getElementById(id)?.textContent||'').join(' ');
  const own=[input.getAttribute('aria-label'),namedBy,...Array.from(input.labels||[],node=>node.textContent)];
  const kind=labels=>Object.entries(names).filter(([,aliases])=>labels.some(text=>aliases.includes(normalize(text))));
  for(let node=input.parentElement;node && !node.matches('body,html');node=node.parentElement){
    if(node.querySelectorAll('input[type=file]').length!==1)break;
    if(node.querySelector('input:not([type=file],[type=hidden]),select,textarea'))break;
    const labels=[...own,node.getAttribute('aria-label'),...Array.from(node.querySelectorAll('legend,label,h2,h3,h4,[class*=label i],button,[role=button]'),el=>el.innerText)];
    const matches=kind(labels);
    if(matches.length>1)return {problem:'ATTACHMENT_PURPOSE'};
    if(matches.length===1){
      [key]=matches[0];label=labels.find(text=>matches[0][1].includes(normalize(text)));
      region=node;
      if(node.matches('fieldset,section,[role=group],.field,.form-item,.form-field') ||
          node.querySelector('output,a[href],li,[data-file-name]'))break;
    }
    if(node.matches('form,main') || node.querySelectorAll('input:not([type=file],[type=hidden]),select,textarea').length)break;
  }
  if(!region || !key)return {problem:'ATTACHMENT_PURPOSE'};
  const description=region.innerText||'';
  const ancestorNames=[];
  for(let node=region;node;node=node.parentElement)ancestorNames.push(node.getAttribute('aria-label')||'',node.querySelector(':scope > legend,:scope > h1,:scope > h2')?.textContent||'');
  if(/全局简历|简历库|我的文件|所有申请|resume library/iu.test(description+' '+ancestorNames.join(' ')) ||
    input.multiple || !(input.form || region.closest('form,section,fieldset,[role=group]')))
    return {key,label,problem:'ATTACHMENT_SCOPE'};
  const cards=Array.from(region.querySelectorAll('output,a,li,[data-file-name],[class*=filename i],[class*=file-name i]'))
    .filter(el=>el.checkVisibility()).map(el=>({el,text:(el.dataset.fileName||el.textContent).trim()}))
    .filter(item=>/\.(pdf|docx?|jpe?g|png|webp|txt)$/iu.test(item.text));
  const files=cards.filter(item=>!cards.some(other=>other!==item && item.el.contains(other.el))).map(item=>item.text);
  const actions=Array.from(region.querySelectorAll('button,[role=button],a')).filter(el=>el.checkVisibility()).map(el=>normalize(el.innerText || el.getAttribute('aria-label')));
  const replace=/替换|重新上传|replace/iu.test(label) || actions.some(t=>/^(替换|重新上传|替换简历|replaceresume|replace)$/iu.test(t));
  const empty=!input.files.length && files.length===0 && !/删除|移除|已上传|\.(pdf|docx?|jpe?g|png)\b/iu.test(description) &&
    actions.every(t=>['上传','上传文件','选择文件','点击上传',...names[key]].includes(t));
  const acknowledged=/上传成功|替换成功|uploaded successfully|upload complete/iu.test(description);
  return {key,label,files,replace,empty,acknowledged,selected:Array.from(input.files,file=>file.name)};
}
