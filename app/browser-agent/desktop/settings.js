'use strict';

function createPreferences(onChange){
  const storageKey='careerdesk.appearance';
  const defaults={pinTasks:true,issueLimit:'all',logMode:'open',defaultArchive:'board',reduceMotion:false};
  const prefs={...defaults};
  const controls=Object.keys(defaults);
  const note=$('preferenceNote');
  const isSwitch=id=>typeof defaults[id]==='boolean';
  function display(){
    for(const id of controls){
      const node=$(id);
      if(isSwitch(id))node.checked=prefs[id];
      else node.value=prefs[id];
    }
    document.documentElement.classList.toggle('reduceMotion',prefs.reduceMotion);
  }
  function save(next){
    try{localStorage.setItem(storageKey,JSON.stringify(next));}
    catch{
      display();
      note.textContent='本机偏好保存失败，已保留原设置。';
      return;
    }
    Object.assign(prefs,next);
    display();
    note.textContent='';
    onChange();
  }
  let saved;
  try{saved=JSON.parse(localStorage.getItem(storageKey));}
  catch{note.textContent='未能读取本机偏好，正在使用默认设置。';}
  for(const id of controls){
    const value=saved?.[id];
    if(isSwitch(id)?typeof value==='boolean':[...$(id).options].some(option=>option.value===value))prefs[id]=value;
    $(id).onchange=()=>save({...prefs,[id]:isSwitch(id)?$(id).checked:$(id).value});
  }
  $('resetPreferences').onclick=()=>save(defaults);
  display();
  return prefs;
}
