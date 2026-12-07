'use strict';
let target;
async function refresh(){
  const list=await window.desk.reminder('list');
  target=list[0];
  if(target)document.getElementById('loginTarget').textContent='标签页 '+target.id+' · '+target.host;
}
document.getElementById('loginFocus').onclick=()=>target && window.desk.reminder('focus',target.id);
document.getElementById('loginLater').onclick=()=>target && window.desk.reminder('dismiss',target.id);
window.desk.loginChanged(refresh);
refresh();
