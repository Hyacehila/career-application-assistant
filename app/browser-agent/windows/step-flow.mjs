export const nextStepLabel=/^(?:下一步|继续填写|继续申请|继续(?=$|[\s:：>＞→(（])|(?:next(?: step)?|continue)(?=$|[\s:：>＞→(（]))/iu;

// Read the relationship between a visible step indicator and a form panel in the same document.
export function linkedFormStep(button,labelPattern){
  if(!button.matches('button[type=button][aria-controls]') || button.closest('a[href]') || button.hasAttribute('formaction'))return;
  const label=button.innerText?.trim()||'';
  if(!labelPattern.test(label))return;
  const doc=button.ownerDocument;
  const visible=node=>node?.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
  const indicators=[...doc.querySelectorAll('[aria-current=step][aria-controls]')].filter(visible);
  if(indicators.length!==1)return;
  const current=indicators[0],next=current.nextElementSibling;
  const fromId=current.getAttribute('aria-controls'),toId=button.getAttribute('aria-controls');
  if(!visible(next) || !toId || toId===fromId || next.getAttribute('aria-controls')!==toId)return;
  const from=doc.getElementById(fromId),to=doc.getElementById(toId);
  if(!visible(from) || !to || visible(to) || !from.contains(button) && !(button.form && button.form.contains(from)))return;
  const currentLabel=current.innerText?.trim()||'',nextLabel=next.innerText?.trim()||'';
  const heading=to.querySelector(':scope > legend,:scope > h2,:scope > h3,:scope > [role=heading]');
  const description=[label,currentLabel,nextLabel,to.getAttribute('aria-label'),heading?.textContent,
    button.parentElement?.querySelector(':scope > p,:scope > small')?.innerText].filter(Boolean).join(' ');
  if(/预览|确认|提交|投递|立即申请|完成申请|preview|confirm|submit|apply now|finish application|review application/iu.test(description) ||
    !/个人资料|基本信息|个人信息|联系方式|教育(?:经历|背景|信息)|(?:工作|项目|实习)经历|技能|资格|附件|作品|personal information|contact information|education|experience|skills|documents|attachments|portfolio/iu.test(nextLabel) ||
    to.matches('dialog,[role=dialog]') || to.querySelector('input[type=password],input[autocomplete=one-time-code]') ||
    !to.querySelector('input:not([type=hidden],[type=button],[type=submit],[type=reset],:disabled),select:not(:disabled),textarea:not(:disabled)'))return;
  return {fromId,toId,nextLabel};
}

export function isFormStepVisible({fromId,toId}){
  const visible=node=>node?.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
  const current=[...document.querySelectorAll('[aria-current=step][aria-controls]')].filter(visible);
  return current.length===1 && current[0].getAttribute('aria-controls')===toId &&
    Boolean(visible(document.getElementById(toId))) && !visible(document.getElementById(fromId));
}
