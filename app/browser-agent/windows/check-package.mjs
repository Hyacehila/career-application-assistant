import { createReadStream } from 'node:fs';
import { readdir,readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Verify the finished application independently of the build script.
const application=[
  'index.html','login.html','login.js','bridge.js','logo.png','profile-editor.js','archive.js','settings.js','renderer.js','style.css',
];
const runtime=[
  'CareerDesk.exe','CareerDesk.exe.config','使用说明.md','Microsoft.Web.WebView2.Core.dll',
  'Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll','WebView2-LICENSE.txt','WebView2-NOTICE.txt',
];
const agent=[
  'runtime/node.exe','runtime/LICENSE.txt',
  'windows/practice/campus.html','windows/practice/sample.mjs',
  ...['agent','archive','attachments','browser-use','choices','chrome','date-calendar','default-choices','default-values','desktop','engine',
    'education','entry','existing-chrome','experiences','form-context','form-dom','form-fields','form-tools','mainland-cities','model','personal-fields','picker','profile','profile-schema','resume-import','resume-reader','session','step-flow','user-error']
    .map(name=>'windows/'+name+'.mjs'),
  ...['LICENSE','package.json','dist/index.js','THIRD_PARTY.txt']
    .map(name=>'node_modules/@browser_use/pi/'+name),
];
const knownProvider=/(?<![a-z0-9])(?:sk-(?:proj-|ant-)?[a-z0-9_-]{24,}|gh[pousr]_[a-z0-9_]{24,}|github_pat_[a-z0-9_]{30,})/iu;
const assignment=/(?:\b(?:[a-z]+[-_])*api[-_]?key["']?\s*[:=]\s*["'\x60]|(?:\bauthorization\b["']?\s*[:=]\s*["'\x60])?Bearer[ \t]+)[a-z0-9_.~+/=-]{12,}/iu;
const privateMaterial=/resume_materials_net\.md|求职资料库_央企科技|job_search_preferences\.md|synthetic-token/iu;
export function checkProgramText(text){
  if(knownProvider.test(text) || assignment.test(text) || privateMaterial.test(text))
    throw Error('发布资源包含疑似密钥或私有资料，已停止打包。');
}

// Only the explicit live acceptance test passes a credential for an exact
// in-memory search. Do not print the matched bytes or include them in errors.
async function inspectContents(file,needles){
  if(/\.(?:[cm]?js|html|json|css|md|txt|config)$/iu.test(file)){
    checkProgramText(await readFile(file,'utf8'));
  }
  const keep=Math.max(256,...needles.map(bytes=>bytes.length));
  let suffix=Buffer.alloc(0);
  for await(const bytes of createReadStream(file,{highWaterMark:1024*1024})){
    const chunk=Buffer.concat([suffix,bytes]);
    if(needles.some(needle=>chunk.includes(needle)))throw Error('安装目录包含测试凭据，禁止分发。');
    if(chunk.includes('sk-') || chunk.includes('ghp_') || chunk.includes('github_pat_')){
      if(knownProvider.test(chunk.toString('latin1')))throw Error('发布文件包含疑似密钥，已停止打包。');
    }
    if(chunk.includes('sk-','utf16le') && (knownProvider.test(chunk.toString('utf16le')) ||
       knownProvider.test(chunk.subarray(1).toString('utf16le'))))throw Error('发布文件包含疑似凭据，已停止打包。');
    suffix=chunk.subarray(-keep);
  }
}

export async function checkPackage(directory,{credential}={}){
  const expected=new Set([...runtime,...application.map(f=>'resources/app/'+f),
    ...agent.map(f=>'resources/agent/'+f)]);
  const needles=credential?[Buffer.from(credential),Buffer.from(credential,'utf16le'),
    Buffer.from(Buffer.from(credential).toString('base64'))]:[];
  const files=[];
  async function visit(prefix){
    for(const entry of await readdir(path.join(directory,prefix),{withFileTypes:true})){
      const name=prefix+entry.name;
      if(entry.isDirectory() && [...expected].some(file=>file.startsWith(name+'/'))){
        await visit(name+'/');continue;
      }
      if(!entry.isFile())throw Error('发布目录中存在未经允许的目录或链接。');
      if(!expected.delete(name))throw Error('发布目录存在清单以外的文件。');
      files.push(path.join(directory,name));
    }
  }
  await visit('');
  if(expected.size)throw Error('发布清单中的程序文件不完整。');
  for(const file of files)await inspectContents(file,needles);
  return files.length;
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  await checkPackage(path.resolve(process.argv[2]));
}
