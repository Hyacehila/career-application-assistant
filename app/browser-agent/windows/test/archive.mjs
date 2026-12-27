import assert from 'node:assert/strict';
import {test} from 'node:test';
import {newEntry,archiveStore} from '../archive.mjs';

const facts={company:'企业甲',position:'开发工程师',location:'深圳',appliedOn:'2024-02-29',confirmed:true};
const task={id:12,slot:0,url:'https://jobs.example.test/apply?secret=sample#session',
  values:{name:'虚构候选人',resume:'attachment'},progress:{status:'review'}};

test('archive requires explicit user confirmation and excludes practice tasks',()=>{
  for(const confirmed of [false,undefined,1,'true'])assert.throws(()=>newEntry(task,{...facts,confirmed}),/确认/u);
  assert.throws(()=>newEntry({...task,practice:{sample:2}},facts),/确认/u);
  assert.throws(()=>newEntry(null,{...facts,confirmed:false}),/确认/u);
});
test('retain only job metadata, ignore supplied status, identity and source when archiving',()=>{
  const row=newEntry(task,{...facts,id:'override',stage:'offer',host:'override',values:task.values,url:task.url});
  assert.equal(row.stage,'applied');
  assert.equal(row.host,'jobs.example.test');
  assert.notEqual(row.id,'override');
  assert.doesNotMatch(JSON.stringify(row),/虚构候选人|attachment|secret|session|override|\/apply/u);
  assert.equal(newEntry(null,facts).host,'');
  assert.deepEqual(Object.keys(row).sort(),['id','revision','createdAt','host','company','position','location','appliedOn','stage'].sort());
});
test('reject incomplete, invalid or future submissions without a storage call',()=>{
  for(const invalid of [{company:'  '},{company:'\n公司'},{company:'长'.repeat(101)},{position:''},{position:null},
    {appliedOn:'2026-02-29'},{appliedOn:'2024-04-31'},{appliedOn:'9999-12-31'},{appliedOn:'today'},{location:['上海']}])
    assert.throws(()=>newEntry(task,{...facts,...invalid}),/请/u);
  assert.equal(newEntry(task,{...facts,company:' 企业甲 '}).company,'企业甲');
});
test('sort, edit and remove duplicate job names independently and reject stale edits',async()=>{
  const rows={};
  const store=archiveStore(async ({action,id,previous,next,slot})=>{
    assert.equal(slot,0);
    if(action==='loadArchive')return {...rows};
    assert.equal(action,'changeArchive');
    assert.equal(rows[id]??null,previous);
    if(next===null)delete rows[id];
    else rows[id]=next;
  });
  const older=newEntry(task,facts),newer=newEntry(task,{...facts,appliedOn:'2024-03-01'});
  await store.add(older);await store.add(newer);
  assert.deepEqual(await store.list(),[newer,older]);
  await assert.rejects(store.edit({...older,stage:'unrecognized'}),/阶段/u);
  const updated=await store.edit({...older,action:'updateArchive',stage:'interview_hr',host:'changed'});
  assert.equal(updated.host,older.host);
  assert.notEqual(updated.revision,older.revision);
  await assert.rejects(store.edit({...older,action:'deleteArchive'}),/变更/u);
  await assert.rejects(store.edit({...older,action:'updateArchive',stage:'offer'}),/变更/u);
  assert.deepEqual(await store.list(),[newer,updated]);
  await store.edit({...updated,action:'deleteArchive'});
  assert.deepEqual(await store.list(),[newer]);
  await assert.rejects(store.edit({...updated,action:'deleteArchive'}),/变更/u);
});
