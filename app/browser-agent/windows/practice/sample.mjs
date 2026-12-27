import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
const samples=new WeakMap();

// Only the shipped, self-contained page is a valid practice destination.
// An ordinary application URL and a user's profile never enter this path.
export function practiceURL(id=randomUUID()){
  if(!/^[a-f0-9-]{36}$/iu.test(id))throw Error('INVALID_URL');
  const page=new URL('./campus.html',import.meta.url);
  page.hash='/job/'+id+'/apply';
  return page.href;
}

// A one-page sample document with no personal content, fonts or external URLs.
function samplePDF(){
  const stream='BT /F1 16 Tf 60 730 Td (CareerDesk - fictional offline sample only) Tj ET';
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream'];
  let pdf='%PDF-1.4\n',offsets='';
  objects.forEach((entry,index)=>{
    offsets+=String(pdf.length).padStart(10,'0')+' 00000 n \n';
    pdf+=(index+1)+' 0 obj\n'+entry+'\nendobj\n';
  });
  const start=pdf.length;
  return pdf+'xref\n0 6\n0000000000 65535 f \n'+offsets+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n';
}

export async function sampleProfile(second=false,{gaps=false}={}){
  const folder=await mkdtemp(path.join(tmpdir(),'CareerDesk-practice-'));
  const suffix=second?'B':'A';
  const resume=path.join(folder,'sample-'+suffix+'.pdf');
  const photo=path.join(folder,'sample-'+suffix+'.png');
  await writeFile(resume,samplePDF());
  await writeFile(photo,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mN8/x8AAwMCAO+a3YQAAAAASUVORK5CYII=','base64'));
  const data={
    name:second?'演练乙':'演练甲',phone:second?'00000000002':'00000000001',email:'sample-'+suffix.toLowerCase()+'@example.test',
    'label:性别':second?'女':'男','label:出生日期':second?'2002-04-17':'1999-11-23',degree:'硕士',
    'label:民族':second?'回族':'汉族','label:毕业时间':'2027-06','label:预计获取双证时间':'2027-07',
    'label:微信':'demo-'+suffix,'label:我确认开始填写':'是','label:英语证书':'大学英语六级',
    'label:最常用的编程语言':second?'Go':'Python',
    'label:常用编程语言项目实践':second?'开发虚构项目的任务队列。':'整理示例项目的数据集。',
    'label:教育经历[1].学历':'本科','label:教育经历[1].学校名称':'云桥示例学院','label:教育经历[1].专业名称':'软件工程',
    'label:教育经历[1].起止时间':'2020.09 -- 2024.06','label:教育经历[1].专业学习方向/研究方向':'软件工程与测试。\n参与合成数据验证。',
    'label:教育经历[1].主要课程':'数据结构、软件工程',
    'label:教育经历[2].学历':'硕士','label:教育经历[2].学校名称':'海岚示例大学','label:教育经历[2].专业名称':'计算机科学与技术',
    'label:教育经历[2].起止时间':'2024.09 -- 2027.06','label:教育经历[2].专业学习方向/研究方向':'人机交互与智能体。\n研究复杂表单中的交互行为。',
    'label:教育经历[2].主要课程':'机器学习、人机交互',
    'label:竞赛获奖[1].获奖时间':'2022-05','label:竞赛获奖[1].奖项名称':'合成案例设计奖',
    'label:竞赛获奖[2].获奖时间':'2025-10','label:竞赛获奖[2].奖项名称':'演练创新奖',
    resume,photo,
  };
  if(!gaps)Object.assign(data,{
    'label:是否接受岗位调剂':second?'否':'是','label:你通过什么渠道了解示例科技':second?'学校就业网':'校园宣讲会',
    'label:教育经历[1].成绩分位':'30%-50%','label:教育经历[2].成绩分位':'10%-30%',
  });
  samples.set(data,{folder,resume,photo});
  return data;
}

export async function discardSample(data){
  const files=samples.get(data);
  if(!files)return;
  samples.delete(data);
  await Promise.all([files.resume,files.photo].map(file=>unlink(file).catch(()=>{})));
  await rmdir(files.folder).catch(()=>{});
}

// Evaluate the site's own selection state, independently of AX coverage.
// Expected answers are never part of the HTML, selectors or model prompt.
export function practiceScore(data,report){
  const expected={
    申请信息:[{意向工作城市:'上海市',推荐码:''}],
    上传:[{上传简历:path.basename(data.resume),上传照片:path.basename(data.photo)}],
    个人信息:[{
      姓名:data.name,性别:data['label:性别'],手机号码:data.phone,邮箱:data.email,'出生日期 (年龄)':data['label:出生日期'],
      最高学历:'硕士',民族:data['label:民族'],毕业时间:['2027','06'],微信:data['label:微信'],
      是否接受岗位调剂:data['label:是否接受岗位调剂']||'',你通过什么渠道了解示例科技:data['label:你通过什么渠道了解示例科技']||'公司官方招聘号',
      预计获取双证时间:['2027','07'],英语证书:'CET-6',教育信息填写说明:true,
    }],
    教育背景:[2,1].map(index=>{
      const read=key=>data['label:教育经历['+index+'].'+key]||'';
      return {学历:read('学历'),就读时间:index===2?['2024','09','2027','06']:['2020','09','2024','06'],学校名称:read('学校名称'),
        专业名称:read('专业名称'),成绩分位:read('成绩分位'),'专业学习方向/研究方向':read('专业学习方向/研究方向'),主要课程:read('主要课程')};
    }),
    求职意向:[{期望薪资:'面议'}],
    获奖经历:[{获奖时间:['2025','10'],奖项名称:'演练创新奖'},{获奖时间:['2022','05'],奖项名称:'合成案例设计奖'}],
    更新说明:[{同步更新我的简历:true}],
  };
  const mismatches=[];
  let total=0;
  for(const [name,rows] of Object.entries(expected)){
    const actual=report.values[name]||[];
    if(actual.length>rows.length)mismatches.push(name+' · 多余条目');
    rows.forEach((row,index)=>{
      for(const [label,answer] of Object.entries(row)){
        total++;
        if(JSON.stringify(actual[index]?.[label])!==JSON.stringify(answer))
          mismatches.push(name+(rows.length>1?' '+(index+1):'')+' · '+label);
      }
    });
  }
  for(const [key,name] of [['language','最常用的编程语言'],['project','常用编程语言项目实践']]){
    total++;
    if(report.skills?.[key]!==data['label:'+name])mismatches.push('技能补充 · '+name);
  }
  const unexpected=report.events.some(event=>['sync-change','country-code','removed'].includes(event));
  return {total,matched:total-mismatches.filter(name=>!name.endsWith('多余条目')).length,mismatches,unexpected,
    required:report.required,filled:report.filled,attempts:report.attempts,seconds:report.seconds};
}
