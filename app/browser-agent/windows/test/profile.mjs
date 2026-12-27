import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {educationRows,normalizeProfile} from '../profile.mjs';
import {personalFieldKey} from '../personal-fields.mjs';
import {importChanges,recognizeResume,resumeFacts,resumeText} from '../resume-import.mjs';
import {presets} from '../model.mjs';

test('origin aliases share the most detailed compatible spelling, distinct old values require a choice',()=>{
  const saved=normalizeProfile({'label:户籍所在地':'湖北省武汉市','label:籍贯':'湖北武汉',location:'乙市',
    'label:现居地/现家庭住址':'虚构地址','label:相关资料证明人':'已弃用','label:个人信息[0].海外工作 / 学习经历':'已弃用'});
  assert.deepEqual(saved,{'label:籍贯':'湖北省武汉市',location:'乙市','label:现居地/现家庭住址':'虚构地址'});
  assert.equal(personalFieldKey('户籍地 / 籍贯'),'label:籍贯');
  assert.equal(personalFieldKey('现居地 / 现家庭住址'),'label:家庭住址');
  assert.equal(personalFieldKey('现居地'),'location');
  const ambiguous={'label:籍贯':'甲地','label:户籍地':'乙地'};
  assert.deepEqual(normalizeProfile(ambiguous,{editable:true}),ambiguous);
  assert.throws(()=>normalizeProfile(ambiguous),/户籍地与籍贯不同/u);
});

test('single-school legacy fields retain the detailed qualification and become an editable record once',()=>{
  const saved=normalizeProfile({school:'某校',major:'某专业',degree:'本科','label:最高学位':'工学学士',education:'原来的补充说明'});
  assert.deepEqual(saved,{'label:教育经历[1].学校名称':'某校','label:教育经历[1].学历':'工学学士',
    'label:教育经历[1].专业':'某专业','label:教育经历[1].补充说明':'原来的补充说明'});
  assert.deepEqual(normalizeProfile(saved),saved);
  const conflict=normalizeProfile({degree:'本科','label:最高学位':'硕士'},{editable:true});
  assert.deepEqual(Object.values(conflict),['本科','硕士']);
  assert.throws(()=>normalizeProfile(conflict),/学历与学位不一致/u);
});

test('education sort is stable, treats current as first and never borrows missing fields from older rows',()=>{
  const saved=normalizeProfile({degree:'过期',major:'过期专业',education:'不参与填写',
    'label:教育经历[13].学校名称':'未知一','label:教育经历[3].学校名称':'未知二',
    'label:教育经历[7].起止时间':'2021-09 到 2024-06','label:教育经历[7].学位':'学士','label:教育经历[7].专业':'早期专业',
    'label:教育经历[6].毕业日期':'2024-06','label:教育经历[6].入学时间':'2022-09',
    'label:教育经历[9].入学时间':'2021-09','label:教育经历[9].结束日期':'2024-06',
    'label:教育经历[4].结束时间':'在读','label:教育经历[4].学校':'示例大学','label:教育经历[4].学历':'研究生'});
  const order=data=>educationRows(data).map(row=>row[0].match(/\[(\d+)\]/u)[1]);
  assert.deepEqual(order(saved),['4','6','7','9','13','3']);
  assert.deepEqual(order(normalizeProfile(saved)),order(saved));
  assert.ok(!Object.hasOwn(saved,'degree') && !Object.hasOwn(saved,'education'));
  const task=normalizeProfile(saved,{forFilling:true});
  assert.equal(task.degree,'研究生');assert.equal(task.school,'示例大学');
  assert.ok(!Object.hasOwn(task,'major'));
  assert.deepEqual({...normalizeProfile(task)},{...saved});
});

test('resume model results must match source text and cannot import authorizations or local attachments',()=>{
  const source='示例同学\n户籍地 甲地\n同意\nD:/demo.pdf\n书写多行\n项目内容\n例子';
  const {values,skipped}=resumeFacts({fields:{姓名:'示例同学',户籍所在地:'甲地',资料真实性声明:'同意',
    简历附件:'D:/demo.pdf',手机号码:'不存在',相关资料证明人:'例子',个人主页:'D:/demo.pdf'},
    records:{项目经历:[{项目名称:'例子',项目描述:'书写多行\n项目内容'}]}},source);
  assert.equal(skipped,5);
  assert.deepEqual(values,{name:'示例同学','label:籍贯':'甲地','label:项目经历[1].项目名称':'例子',
    'label:项目经历[1].项目描述':'书写多行\n项目内容'});
  assert.throws(()=>resumeFacts({fields:{性别:'无依据'}},source),/未识别/u);
  assert.throws(()=>resumeFacts({others:{}},source),/格式/u);
});

test('resume import keeps a full name intact without inferring a surname boundary',()=>{
  const {values,skipped}=resumeFacts({fields:{姓名:'欧阳星',姓:'欧',名:'阳星'}},'欧阳星');
  assert.deepEqual(values,{name:'欧阳星'});
  assert.equal(skipped,2);
});

test('same-school degrees stay distinct, preserve old ids, and repeat imports make no changes',()=>{
  const current={'label:教育经历[7].学校':'示例大学','label:教育经历[7].学历':'学士','label:教育经历[7].起止时间':'2020-09 至 2024-06'};
  const incoming=normalizeProfile({
    'label:教育经历[1].学校名称':'示例大学','label:教育经历[1].学历':'本科','label:教育经历[1].专业':'软件',
    'label:教育经历[1].开始时间':'2020-09','label:教育经历[1].结束时间':'2024-06',
    'label:教育经历[2].学校名称':'示例大学','label:教育经历[2].学历':'硕士','label:教育经历[2].结束时间':'至今'});
  const changes=importChanges(current,incoming);
  assert.deepEqual(changes.map(item=>item.key),['label:教育经历[8].学校名称','label:教育经历[8].学历',
    'label:教育经历[8].结束时间','label:教育经历[7].专业']);
  assert.equal(new Set(changes.map(item=>item.section)).size,2);
  const merged={...current,...Object.fromEntries(changes.map(item=>[item.key,item.value]))};
  assert.deepEqual(importChanges(merged,incoming),[]);
});

test('every provider preset and a custom basic endpoint receive only the resume and extraction schema',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'careerdesk-reader-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=path.join(dir,'private-file.md');
  await writeFile(file,'姓名：示例同学\n本科\n软件工程');
  const custom={...presets.custom,endpoint:'https://example.test/basic',model:'test',basic:true};
  for(const config of [...Object.values(presets).filter(item=>item.endpoint),custom]){
    let requests=0;
    const fetcher=async (url,{body})=>{
      requests++;
      assert.equal(url,config.endpoint);
      assert.ok(!body.includes('private-file'));
      const request=JSON.parse(body);
      const input=JSON.parse(request.messages.at(-1).content);
      assert.deepEqual(Object.keys(input).sort(),['resume','schema','task']);
      assert.equal(input.task,'resume');
      assert.ok(input.schema.records.教育经历.includes('学历'));
      assert.ok(!input.schema.fields.includes('资料真实性声明') && !input.schema.fields.includes('简历附件'));
      const answer=JSON.stringify({fields:{姓名:'示例同学'},records:{教育经历:[{学位:'本科',专业:'软件工程'}]}});
      if(config.format==='anthropic'){
        assert.ok(request.max_tokens>=4096);
        return Response.json({content:[{type:'text',text:answer}]});
      }
      if(config.basic)assert.deepEqual(Object.keys(request).sort(),['messages','model']);
      return Response.json({choices:[{message:{content:answer}}]});
    };
    const result=await recognizeResume(file,config,{fetcher});
    assert.equal(requests,1);
    assert.equal(result.values.name,'示例同学');
    assert.equal(result.values['label:教育经历[1].学历'],'本科');
  }
});

test('file reader handles UTF-8, rejects malformed or oversized data, and observes cancellation',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'careerdesk-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=path.join(dir,'样本.MARKDOWN');
  await writeFile(file,'\uFEFF示例大学\r\n学士');
  assert.deepEqual(await resumeText(file),{text:'示例大学\n学士',usedOCR:false});
  await assert.rejects(resumeText(file,{signal:AbortSignal.abort()}),{name:'AbortError'});
  await assert.rejects(resumeText(file+'.cmd'),/请选择/u);
  await writeFile(file,Buffer.from([255,254,0]));
  await assert.rejects(resumeText(file),/UTF-8/u);
  await writeFile(file,'0'.repeat(120001));
  await assert.rejects(resumeText(file),/正文过长/u);
  await writeFile(file,Buffer.alloc(16*1024*1024+1));
  await assert.rejects(resumeText(file),/16 MB/u);
});
