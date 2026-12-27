import { randomUUID } from 'node:crypto';
import { UserError } from './user-error.mjs';

const stages=new Set(['applied','assessment','interview_1','interview_2','interview_3','interview_hr','offer','rejected','withdrawn']);
const changed=()=>new UserError('该岗位已变更，请重新打开投递归档。');

function field(value,max,required=true){
  if(typeof value!=='string' || (required && !value.trim()) || value.length>max || /[\x00-\x1f\x7f]/u.test(value))
    throw new UserError('请核对公司、岗位和地点。');
  return value.trim();
}

function details({company,position,location='',appliedOn,stage},creating=false){
  const now=new Date();
  const today=new Date(now.getTime()-now.getTimezoneOffset()*60000).toISOString().slice(0,10);
  if(typeof appliedOn!=='string' || !/^\d{4}-\d\d-\d\d$/u.test(appliedOn) || appliedOn>today ||
    !Number.isFinite(Date.parse(appliedOn)) || new Date(appliedOn).toISOString().slice(0,10)!==appliedOn)
    throw new UserError('请选择有效的投递日期，最晚为今天。');
  if(!creating && !stages.has(stage))throw new UserError('请选择有效的投递阶段。');
  return {company:field(company,100),position:field(position,150),location:field(location,80,false),
    appliedOn,stage:creating?'applied':stage};
}

// Only job metadata is retained. Never serialize a task, a complete URL or a page snapshot.
export function newEntry(task,payload){
  if(task?.practice || payload.confirmed!==true)throw new UserError('请先确认你已在招聘网站完成投递。');
  return {id:randomUUID(),revision:randomUUID(),createdAt:Date.now(),host:task?new URL(task.url).hostname:'',...details(payload,true)};
}

export function archiveStore(profileRequest){
  const load=()=>profileRequest({action:'loadArchive',slot:0});
  async function change(id,previous,entry){
    await profileRequest({action:'changeArchive',slot:0,id,previous,next:entry?JSON.stringify(entry):null});
  }
  return {
    async list(){
      const rows=await load();
      return Object.values(rows).map(item=>JSON.parse(item))
        .sort((a,b)=>b.appliedOn.localeCompare(a.appliedOn) || b.createdAt-a.createdAt);
    },
    add:entry=>change(entry.id,null,entry),
    async edit(payload){
      const {id,revision}=payload;
      const rows=await load();
      if(typeof id!=='string' || !Object.hasOwn(rows,id))throw changed();
      const row=JSON.parse(rows[id]);
      if(row.revision!==revision)throw changed();
      const next=payload.action==='deleteArchive'?null:{...row,...details(payload),revision:randomUUID()};
      await change(id,rows[id],next);
      return next;
    }
  };
}
