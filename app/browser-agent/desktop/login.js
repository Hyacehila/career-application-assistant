'use strict';
let target;
async function refresh(){
  const [next]=await window.desk.reminder('list');
  // Showing the popup again after a failed switch also refreshes the list.
  // Keep the explanation visible until the user chooses another task.
  if(next?.id===target?.id)return;
  target=next;
  if(target)document.getElementById('loginTarget').textContent='标签页 '+target.id+' · '+target.host;
}
document.getElementById('loginFocus').onclick=async event=>{
  if(!target)return;
  const button=event.currentTarget;
  button.disabled=true;button.textContent='正在切换…';
  try{await window.desk.reminder('focus',target.id);}
  catch(error){document.getElementById('loginTarget').textContent=error.message.includes('前台窗口')?
    'Windows 暂无前台窗口，返回桌面后重试。':'未切换成功，请在工作台查看标签页状态。';}
  finally{button.disabled=false;button.textContent='前往 Chrome 登录';}
};
document.getElementById('loginLater').onclick=()=>target && window.desk.reminder('dismiss',target.id);
window.desk.loginChanged(refresh);
refresh();
