import { stat } from 'node:fs/promises';
import { extname, isAbsolute } from 'node:path';

const documentExtensions=['.pdf','.docx','.doc'];
export const attachmentKinds={
  resume:{label:'简历附件',extensions:documentExtensions},
  photo:{label:'证件照',extensions:['.jpg','.jpeg','.png','.webp']},
  transcript:{label:'成绩单',extensions:documentExtensions},
  englishResume:{label:'英文简历',extensions:documentExtensions},
};

export async function canSupplementAttachment(key,file,previous){
  if(!Object.hasOwn(attachmentKinds,key) || typeof file!=='string' || !isAbsolute(file) ||
    !attachmentKinds[key].extensions.includes(extname(file).toLowerCase()) || !(await stat(file).catch(()=>null))?.isFile())return false;
  if(!previous || previous===file)return true;
  try{return !(await stat(previous)).isFile();}
  catch(error){return ['ENOENT','ENOTDIR'].includes(error.code);}
}

// Runs inside the document. Only read the region belonging to this upload input.
export function attachmentInfo(input,observed,watch) {
  const normalize=text=>(text||'').trim().replace(/[：:*＊✱\s]/gu,'').toLowerCase();
  const names={
    resume:['简历附件','附件简历','上传简历','个人简历','替换简历','重新上传简历','resume','cv','resume/cv','replaceresume'],
    photo:['证件照','证件照附件','上传证件照','个人证件照','上传照片'],
    transcript:['成绩单','成绩单附件','上传成绩单','academictranscript'],
    englishResume:['英文简历','英文简历附件','englishresume']
  };
  let region, key, label, scope, split, context;
  const applicationRoute=/(?:^|\/)(?:apply|application)(?:[/?#]|$)/iu.test(location.pathname+location.hash);
  const namedBy=(input.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>document.getElementById(id)?.textContent||'').join(' ');
  const own=[input.getAttribute('aria-label'),namedBy,...Array.from(input.labels||[],node=>node.textContent)];
  const kind=labels=>Object.entries(names).filter(([,aliases])=>labels.some(text=>aliases.includes(normalize(text))));
  // A drop zone and a separate list of this application's files may share
  // a row with an optional LinkedIn field. Never infer the purpose from an
  // input id, the drop-zone prompt or a heading elsewhere in the form alone.
  const visible=el=>el?.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
  for(let row=input.parentElement,depth=0;row && !row.matches('form,main,body,html');row=row.parentElement,depth++){
    const [left,list]=row.children;
    const zone=left?.querySelector('.file-drop-zone');
    // A heading alone doesn't identify a split uploader. Don't consume a
    // labelled transcript or ordinary file input below the same heading.
    if(!zone || !left.contains(input) || !visible(row))continue;
    const hint=row.previousElementSibling,title=hint?.previousElementSibling;
    const note=list?.querySelector('p');
    if(!visible(title) || !visible(hint) || !/简历|résumé|resume|\bcv\b/iu.test(title.innerText))continue;
    key='resume';label='简历附件';
    const required=input.required || input.getAttribute('aria-required')==='true' || /^[*＊✱]|[*＊✱]$/u.test(title.innerText.trim());
    const review=required && !input.matches(':disabled') && !input.closest('[aria-disabled=true],[inert]');
    const peers=[...row.querySelectorAll('input:not([type=hidden]),textarea,select')].filter(el=>el!==input);
    const accept=input.accept.toLowerCase().split(',').map(text=>text.trim());
    const documents={'.pdf':'application/pdf','.doc':'application/msword','.docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document'};
    const formats=Object.keys(documents).filter(ext=>!input.accept || accept.includes(ext) || accept.includes(documents[ext]));
    if(!applicationRoute || !input.form?.contains(row) || row.children.length!==2 ||
      !visible(zone) || !visible(note) || !/此次申请|本次申请|当前申请|this application/iu.test(note.innerText) ||
      ![...names.resume,'您的简历'].includes(normalize(title.innerText)) ||
      /全局简历|简历库|我的文件|所有申请|resume library/iu.test(hint.innerText) || input.multiple ||
      !formats.length ||
      own.some(text=>normalize(text) && ![...names.resume,'您的简历'].includes(normalize(text))) ||
      peers.length>1 || peers.some(el=>!left.contains(el) || !el.matches('input[type=text],input[type=url]') ||
        normalize(el.placeholder)!=='添加领英简历') || input.matches(':disabled') || input.closest('[aria-disabled=true],[inert]'))
      return {key,label,problem:'ATTACHMENT_SCOPE',review};
    region=row;scope={key,label,depth,tag:row.tagName,split:true};
    context=[title.innerText,hint.innerText,note.innerText].map(text=>text.trim().slice(0,160));
    split={left,list,note,required,formats};
    break;
  }
  if(observed?.split && !split)return {problem:'ATTACHMENT_SCOPE'};
  for(let node=input.parentElement,depth=0;!split && node && !node.matches('body,html');node=node.parentElement,depth++){
    if(node.querySelectorAll('input[type=file]').length!==1)break;
    if(node.querySelector('input:not([type=file],[type=hidden]),select,textarea'))break;
    const captions=[...node.querySelectorAll('span,div,p')].filter(el=>!el.children.length && el.checkVisibility()).map(el=>el.innerText);
    const labels=[...own,node.getAttribute('aria-label'),...Array.from(node.querySelectorAll('legend,label,h2,h3,h4,[class*=label i],button,[role=button]'),el=>el.innerText),...captions];
    const matches=kind(labels);
    if(matches.length>1)return {problem:'ATTACHMENT_PURPOSE'};
    if(matches.length===1){
      [key]=matches[0];label=labels.find(text=>matches[0][1].includes(normalize(text)));
      region=node;
      scope={key,label,depth,tag:node.tagName};
      if(node.matches('fieldset,section,[role=group],.field,.form-item,.form-field') ||
          node.querySelector('output,a[href],li,[data-file-name]'))break;
    }
    if(!region && observed?.depth===depth && observed.tag===node.tagName && names[observed.key]){
      region=node;key=observed.key;label=observed.label;scope=observed;
    }
    if(node.matches('form,main') || node.querySelectorAll('input:not([type=file],[type=hidden]),select,textarea').length)break;
  }
  if(!region || !key)return {problem:'ATTACHMENT_PURPOSE'};
  const description=region.innerText||'';
  const ancestorNames=[];
  for(let node=region;node;node=node.parentElement)ancestorNames.push(node.getAttribute('aria-label')||'',node.querySelector(':scope > legend,:scope > h1,:scope > h2')?.textContent||'');
  // Single-file application uploaders sometimes replace the upload button's
  // caption with the file name. A filename elsewhere is not a replace action.
  const autoParse=key==='resume' && applicationRoute && /上传(?:附加|附件)?简历后.{0,10}自动解析.{0,10}填充申请表/u.test(description);
  const widget=input.closest('[class*="file_upload"]');
  const trigger=widget?.querySelector('button.file_upload-btn');
  const fileButton=Boolean(autoParse && trigger && region.contains(trigger) &&
    trigger.checkVisibility() && !trigger.matches(':disabled,[aria-disabled=true]') && !trigger.closest('a,[inert]') &&
    !trigger.hasAttribute('formaction') && !(trigger.form && trigger.type==='submit') &&
    widget.querySelectorAll('button,[role=button],a,input[type=file]').length===2 &&
    /\.(?:pdf|docx?)$/iu.test(trigger.innerText.trim()));
  const visibleTrigger=Boolean(split) || fileButton || Array.from(region.querySelectorAll('label,button,[role=button]')).some(el=>
    el.checkVisibility() && (el.control===input || names[key].includes(normalize(el.getAttribute('aria-label')||el.innerText))));
  const visibleFormControls=Array.from(document.querySelectorAll('input:not([type=file],[type=hidden]),select,textarea'))
    .filter(el=>el.checkVisibility() && !el.matches(':disabled,[readonly]'));
  const alreadySelected=input.files.length===1;
  const scoped=input.form || region.closest('form,section,fieldset,[role=group]') ||
    (applicationRoute && (visibleTrigger || observed?.key===key || alreadySelected) && visibleFormControls.length>=2);
  const viewOnly=!input.checkVisibility() && !visibleTrigger;
  if(/全局简历|简历库|我的文件|所有申请|resume library/iu.test(description+' '+ancestorNames.join(' ')) ||
    input.multiple || (viewOnly && !alreadySelected && observed?.key!==key))return {key,label,problem:'ATTACHMENT_SCOPE',review:split?.required};
  // A hidden file input often has no required attribute. Look for a CSS
  // asterisk only beside a caption identifying this particular attachment.
  const titled=[...region.querySelectorAll('label,legend,[class*=title i],[class*=label i]')].some(title=>
    title.checkVisibility() && names[key].includes(normalize(title.innerText)) &&
    [title,...title.querySelectorAll('span,i,b,em,small,div')].some(el=>el.checkVisibility() && ['::before','::after'].some(pseudo=>
      /^[*＊✱]$/u.test(getComputedStyle(el,pseudo).content.replace(/^["']|["']$/gu,'').trim()))));
  const required=input.required || input.getAttribute('aria-required')==='true' || region.getAttribute('aria-required')==='true' ||
    Boolean(split?.required) || titled || /^[*＊✱]|[*＊✱]$/u.test(label.trim());
  // A visible required upload can be unsafe to operate yet still needs a
  // reminder. Keep this outside the set of actionable upload controls.
  if(!scoped)return {key,label,problem:'ATTACHMENT_SCOPE',
    review:required && !viewOnly && !input.matches(':disabled') && !input.closest('[aria-disabled=true],[inert]')};
  // Only the application list is authoritative here. A local thumbnail
  // is not a receipt, and the removal instructions are not an old file.
  const ordinary='output,a,li,[data-file-name],[class*=filename i],[class*=file-name i],[class*=file i] span,[class*=file i] div';
  const cardNodes=split?[split.list,...split.list.querySelectorAll('*')]:
    region.querySelectorAll(ordinary+',:is('+ordinary+') *');
  // A tooltip can describe an action rather than the file. Read all
  // sources independently. Collapse repeated labels on one card, never
  // sibling cards (even if their file names are identical).
  const cards=[];
  for(const el of cardNodes){
    if(!visible(el) || split?.note.contains(el) || el.matches('style,script,template'))continue;
    const labels=['data-file-name','title','alt'].map(name=>el.getAttribute(name)).concat(
      [...el.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent));
    const filenames=new Set(labels.flatMap(value=>value?.split(/\r?\n/u) || []).map(s=>s.trim())
      .filter(text=>/\.(pdf|docx?|rtf|jpe?g|png|webp|txt)$/iu.test(text)));
    for(const text of filenames)cards.push({el,text});
  }
  const files=cards.filter(item=>!cards.some(other=>other.el!==item.el && item.text===other.text &&
    item.el.contains(other.el))).map(item=>item.text);
  const actions=Array.from(region.querySelectorAll('button,[role=button],a')).filter(el=>el.checkVisibility() &&
    !(split && el.matches('a') && el.querySelector('input[placeholder="添加领英简历"]'))).map(el=>normalize(el.innerText || el.getAttribute('aria-label')));
  const replace=!split && (/替换|重新上传|replace/iu.test(label) || actions.some(t=>/^(替换|重新上传|替换简历|replaceresume|replace)$/iu.test(t)) ||
    fileButton && actions.length===1 && files.length===1 && files[0]===trigger.innerText.trim());
  const occupied=split && (split.list.innerText.replace(split.note.innerText,'').trim() ||
    [...split.list.querySelectorAll('i,svg,img,a,button,[role=button],[title],[data-file-name]')].some(visible) ||
    [...split.left.querySelectorAll('.file-preview-thumbnails > *')].some(visible));
  const empty=!input.files.length && files.length===0 && !occupied &&
    !/删除|移除|已上传|\.(pdf|docx?|jpe?g|png)\b/iu.test(split?split.left.innerText:description) &&
    actions.every(t=>['上传','上传文件','选择文件','点击上传',...names[key]].includes(t));
  const success=/上传成功|替换成功|uploaded successfully|upload complete/iu;
  const failure=/上传失败|上传出错|替换失败|upload failed/iu;
  const failed=failure.test(description);
  const status=split?.left.querySelector('.file-preview-status');
  const receipt=split?[split.list.innerText.replace(split.note.innerText,''),visible(status)?status.innerText:'']
    .join('\n').split(/\n/u).some(line=>/^(?:文件|简历)?(?:上传成功|uploaded successfully|upload complete)[.。!！]?$/iu.test(line.trim())):
    success.test(description);
  const acknowledged=!failed && receipt;
  if(watch){
    if(split || !replace || !acknowledged || files.length!==1 || key!==observed?.key ||
      scope.tag!==observed.tag || scope.depth!==observed.depth)return;
    return watch(success,failure,region);
  }
  const file=input.files.length===1?input.files[0]:null;
  return {key,label,scope,context,files,replace,empty,acknowledged,failed,autoParse,formats:split?.formats,
    viewOnly:viewOnly || Boolean(split && !empty),listed:Boolean(split && (occupied || input.files.length || files.length)),
    required,selected:Array.from(input.files,file=>file.name),
    selection:file?{size:file.size,modified:file.lastModified}:undefined};
}
