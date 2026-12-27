export function createResumeImport({$,request,modelErrors,apply}){
  const dialog=$('resumeDialog'),file=$('resumeFile'),status=$('resumeStatus');
  const review=$('resumeReview'),action=$('resumeAction'),cancel=$('resumeCancel');
  let session;
  function note(text,failed=false){
    status.textContent=text;
    status.classList.toggle('failed',failed);
  }
  function open(slot,name,values,model){
    session={slot,name,values,model};
    file.value='';review.replaceChildren();review.hidden=true;
    $('resumeTitle').textContent='导入到'+name;
    $('resumeNotice').textContent=model.configured?'开始识别后，所选简历的正文将发送至下方服务，可能产生费用。':'先连接模型，再选择 Markdown、Word 或 PDF 简历。';
    $('resumePicker').hidden=!model.configured;
    $('resumeModel').textContent=model.model;
    $('resumeEndpoint').textContent=model.endpoint;
    working(false);
    action.disabled=model.configured;
    action.textContent=model.configured?'开始识别':'连接模型';
    note('');
    dialog.showModal();
    file.focus();
  }
  function working(busy){
    session.pending=busy;
    file.disabled=action.disabled=busy;
    dialog.setAttribute('aria-busy',String(busy));
    action.textContent=busy?'正在识别…':'开始识别';
    cancel.textContent=busy?'停止识别':'取消';
  }
  function dismiss(){
    if(session?.pending)request('cancelImport').catch(()=>{});
    session=null;
    file.value='';
    review.replaceChildren();
    dialog.close();
  }
  const selected=()=>session.items.filter(item=>item.box.checked);
  function updateCount(){
    const count=selected().length;
    action.disabled=!count;
    action.textContent=count?'填入 '+count+' 项':'请选择内容';
  }
  function showReview({changes,skipped,usedOCR}){
    const skippedText=skipped?'跳过 '+skipped+' 项无法核对的内容。':'';
    if(!changes.length){
      note('已核对的内容与当前资料一致。'+skippedText);
      action.disabled=true;
      return;
    }
    session.items=[];
    $('resumePicker').hidden=true;
    $('resumeTitle').textContent='核对导入内容';
    const conflicts=changes.filter(change=>change.previous).length;
    const differentName=changes.some(change=>change.key==='name' && change.previous);
    $('resumeNotice').textContent=session.name+' · '+(differentName?'姓名与当前资料不同。请核对简历版本，再勾选要填入的内容。':
      '新增 '+(changes.length-conflicts)+' 项'+(conflicts?'，有差异 '+conflicts+' 项。勾选后才会替换原值。':'。取消勾选可跳过该项。'));
    review.hidden=false;
    const sections=new Map();
    for(const change of changes){
      if(!sections.has(change.section)){
        const group=document.createElement('section'),heading=document.createElement('h3');
        heading.textContent=change.section;
        group.append(heading);review.append(group);sections.set(change.section,group);
      }
      const label=document.createElement('label'),box=document.createElement('input');
      const name=document.createElement('span'),details=document.createElement('span');
      name.textContent=change.label;
      box.type='checkbox';box.checked=!differentName && !change.previous;
      if(change.previous){
        const old=document.createElement('small');
        old.textContent='原值　'+change.previous;
        details.append(old);label.className='changed';
      }
      details.append(document.createTextNode(change.value));
      label.append(box,name,details);
      sections.get(change.section).append(label);
      session.items.push({box,change});
    }
    note((usedOCR?'请核对扫描文字。':'')+(skipped?'已跳过 '+skipped+' 项未核实内容。':'')+'附件和授权不变。');
    updateCount();review.scrollTop=0;action.focus({preventScroll:true});
  }
  file.onchange=()=>{action.disabled=!file.files.length;note('');};
  review.onchange=updateCount;
  dialog.oncancel=event=>{event.preventDefault();dismiss();};
  cancel.onclick=dismiss;
  action.onclick=async()=>{
    const current=session;
    if(!current || current.pending)return;
    if(!current.model.configured){dismiss();$('navModel').click();return;}
    if(current.items){
      const fields=selected();
      if(!fields.length)return;
      const result={...current.values};
      for(const {change} of fields)result[change.key]=change.value;
      dismiss();apply(result,fields.length);
      return;
    }
    const input=file.files[0];
    if(!input)return;
    const {model,endpoint,format,basic}=current.model;
    working(true);
    note('正在读取简历并识别字段，完成后可逐项核对。');
    try{
      const data=await window.desk.importResume(input,{slot:current.slot,values:current.values,model,endpoint,format,basic});
      if(session!==current)return;
      working(false);showReview(data);
    }catch(error){
      if(session!==current)return;
      working(false);
      note(modelErrors[error.message] || error.message || '导入失败，请重试。',true);
    }
  };
  return {open};
}
