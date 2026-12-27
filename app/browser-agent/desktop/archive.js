'use strict';

function createArchive(request,notice){
  const phases=[
    {title:'已投递',tone:'sent',stages:{applied:'已投递'}},
    {title:'笔试 / 测评',tone:'test',stages:{assessment:'笔试 / 测评'}},
    {title:'面试',tone:'interview',stages:{interview_1:'一面',interview_2:'二面',interview_3:'三面',interview_hr:'HR 面'}},
    {title:'已结束',tone:'done',stages:{offer:'Offer',rejected:'未通过',withdrawn:'已撤回'}}
  ];
  const stages=Object.assign({},...phases.map(p=>p.stages));
  const query=$('archiveQuery'),filter=$('archiveFilter'),results=$('archiveResults');
  let records=[],view='board',reading=0,saving=false;
  for(const [id,title] of Object.entries(stages)){
    filter.add(new Option(title,id));
    $('entryStage').add(new Option(title,id));
  }
  function el(tag,text,cls){
    const node=document.createElement(tag);
    if(text)node.textContent=text;
    if(cls)node.className=cls;
    return node;
  }
  function button(text,cls,action){
    const node=el('button',text,cls);
    node.type='button';node.onclick=action;
    return node;
  }
  function setView(mode){
    view=mode;
    $('boardView').setAttribute('aria-pressed',String(mode==='board'));
    $('tableView').setAttribute('aria-pressed',String(mode==='table'));
  }
  function card(row){
    const node=button('','jobCard',()=>promptEntry('updateArchive',row));
    node.append(el('span',row.company,'company'),el('strong',row.position));
    const info=el('div','','jobFacts');
    if(!['applied','assessment'].includes(row.stage))info.append(el('span',stages[row.stage],'phaseLabel'));
    if(row.location)info.append(el('span',row.location,'jobLocation'));
    info.append(el('time',row.appliedOn));
    node.append(info);
    node.title=[row.company,row.position,row.location,'查看或编辑投递进度'].filter(Boolean).join(' · ');
    return node;
  }
  function board(rows){
    const grid=el('div','','board');
    for(const phase of phases){
      const group=rows.filter(row=>Object.hasOwn(phase.stages,row.stage));
      const column=el('section','','boardColumn');column.dataset.tone=phase.tone;
      const heading=el('h2',phase.title);
      heading.append(el('span',String(group.length)));
      column.append(heading,...group.map(card));
      if(!group.length)column.append(el('p','暂无岗位','emptyColumn'));
      grid.append(column);
    }
    return grid;
  }
  function table(rows){
    const wrap=el('div','','archiveTable');
    const grid=el('table');
    const header=grid.createTHead().insertRow();
    const headings=['公司','岗位','地点','投递日期','阶段','操作'];
    for(const label of headings)header.append(el('th',label));
    const body=grid.createTBody();
    for(const row of rows){
      const tr=body.insertRow();
      tr.dataset.tone=phases.find(phase=>Object.hasOwn(phase.stages,row.stage)).tone;
      for(const [i,value] of [row.company,row.position,row.location || '—',row.appliedOn,stages[row.stage]].entries()){
        const cell=tr.insertCell();
        cell.dataset.label=headings[i];
        if(i<3)cell.title=value;
        cell.append(el(i===1?'strong':'span',value,i===4?'phaseLabel':i<3?'tableValue':''));
      }
      const edit=button('编辑','textBtn',()=>promptEntry('updateArchive',row));
      edit.setAttribute('aria-label','编辑 '+row.company+' '+row.position);
      tr.insertCell().append(edit);
    }
    wrap.append(grid);
    return wrap;
  }
  function clearSearch(){query.value='';filter.value='';}
  function draw(){
    if(records===null)return;
    const key=query.value.trim().normalize('NFKC').toLowerCase();
    const rows=records.filter(row=>(!filter.value || row.stage===filter.value) &&
      [row.company,row.position,row.location].some(value=>value.normalize('NFKC').toLowerCase().includes(key)));
    $('archiveCount').textContent=rows.length===records.length?'共 '+rows.length+' 个岗位':'匹配 '+rows.length+' / '+records.length;
    if(rows.length)results.replaceChildren(view==='board'?board(rows):table(rows));
    else{
      const empty=el('div','','archiveEmpty card');
      if(records.length)empty.append(el('h2','没有匹配的岗位'),button('清除筛选','',()=>{clearSearch();draw();query.focus();}));
      else empty.append(el('h2','还没有归档的岗位'),el('p','在网站上完成投递后，回到申请详情点“归档”。以前投递的岗位可以直接补录。'),
        button('去申请工作台','primary',()=>$('navApply').click()));
      results.replaceChildren(empty);
    }
  }
  async function refresh(){
    const id=++reading;
    records=null;$('archiveCount').textContent='正在读取…';results.replaceChildren();
    try{
      const rows=await request('listArchive');
      if(id!==reading)return;
      records=rows;draw();
    }catch{
      if(id!==reading)return;
      records=null;$('archiveCount').textContent='读取失败';
      const panel=el('div','','archiveEmpty card');
      panel.append(el('h2','无法读取本机归档'),el('p','请检查本机资料目录和访问权限。'),button('重新读取','',refresh));
      results.replaceChildren(panel);
    }
  }
  query.oninput=filter.onchange=draw;
  $('boardView').onclick=()=>{setView('board');draw();};
  $('tableView').onclick=()=>{setView('table');draw();};
  $('addArchive').onclick=()=>promptEntry('addArchive');
  const dialog=$('entryDialog'),form=$('entryForm');
  const cancel=$('entryCancel'),confirm=$('entryConfirm');
  dialog.oncancel=event=>{if(saving)event.preventDefault();};
  dialog.onclose=()=>{
    if(dialog.open)return;
    form.reset();
    form.onsubmit=cancel.onclick=$('alreadyApplied').onchange=$('deleteArchive').onclick=null;
    $('entryHelp').textContent=$('entryError').textContent='';
  };
  function promptEntry(action,row={},task){
    const deleting=action==='deleteArchive' || action==='deleteTask';
    const editing=action==='updateArchive';
    const creating=!deleting && !editing;
    const today=new Date();
    const date=new Date(today.getTime()-today.getTimezoneOffset()*60000).toISOString().slice(0,10);
    const job=[row.company,row.position].filter(Boolean).join(' · ');
    const label=task?(job || '申请 '+task.id)+' · '+slotName(task.slot):job || '本条记录';
    $('entryTitle').textContent=({deleteTask:'删除这份申请？',deleteArchive:'删除归档记录？',archiveTask:'归档已投递岗位',
      addArchive:'补录已投递岗位',updateArchive:'更新投递进度'})[action];
    $('entryHelp').textContent=({
      deleteTask:label+'。将结束填写并从工作台删除。保留 Chrome 标签页和网页内容，不会撤回申请。',
      deleteArchive:label+'。仅删除本机记录，无法恢复。招聘网站上的申请不受影响。',
      archiveTask:'确认后将结束填写并在本机归档，不会向网站提交申请。',
      addArchive:'记录你已经投递过的岗位，仅保存在本机。',
      updateArchive:'修改仅在本机生效。'+(row.host?'来源为 '+row.host+'。':'')
    })[action];
    $('entryFields').disabled=$('entryFields').hidden=deleting;
    $('entryCompany').value=row.company || '';
    $('entryPosition').value=row.position || '';
    $('entryDate').max=date;
    $('entryDate').value=row.appliedOn || date;
    $('entryLocation').value=row.location || '';
    $('entryStage').value=row.stage || 'applied';
    $('stageLabel').hidden=!editing;
    $('alreadyApplied').checked=false;
    $('confirmApplied').hidden=$('alreadyApplied').disabled=!creating;
    $('deleteArchive').hidden=!editing;
    $('deleteArchive').onclick=()=>promptEntry('deleteArchive',row);
    $('entryError').textContent='';
    const actionLabel=deleting?'确认删除':editing?'保存修改':'确认归档';
    confirm.textContent=actionLabel;
    const canSubmit=()=>{confirm.disabled=saving || (creating && !$('alreadyApplied').checked);};
    $('alreadyApplied').onchange=canSubmit;
    canSubmit();
    confirm.classList.toggle('destructive',deleting);
    cancel.onclick=()=>{
      if(saving)return;
      if(action==='deleteArchive')promptEntry('updateArchive',row);
      else dialog.close();
    };
    form.onsubmit=async event=>{
      event.preventDefault();
      if(saving)return;
      const fields=deleting?{}:{company:$('entryCompany').value,position:$('entryPosition').value,
        location:$('entryLocation').value,appliedOn:$('entryDate').value,stage:$('entryStage').value,
        confirmed:$('alreadyApplied').checked};
      const target=task?{taskId:task.id,slot:task.slot}:{id:row.id,revision:row.revision};
      saving=true;
      confirm.disabled=cancel.disabled=$('deleteArchive').disabled=true;
      confirm.textContent=task?'正在结束会话…':'正在保存…';
      $('entryError').textContent='';
      try{
        await request(action,{...target,...fields});
        dialog.close();
        if(task)notice(action==='deleteTask'?'已从工作台删除。':'已移入投递归档。');
        else{
          if(action==='addArchive')clearSearch();
          await refresh();
        }
      }catch(error){
        $('entryError').textContent=error.message+(action==='archiveTask'?' 申请仍保留在工作台。':'');
      }finally{
        saving=false;
        cancel.disabled=$('deleteArchive').disabled=false;
        canSubmit();
        confirm.textContent=actionLabel;
      }
    };
    if(!dialog.open)dialog.showModal();
    (deleting?cancel:editing?$('entryStage'):$('entryCompany')).focus();
  }
  return {
    show(mode){setView(mode);clearSearch();return refresh();},
    task(action,task){if(task && !task.practice)promptEntry(action,task.progress.job || {},task);}
  };
}
