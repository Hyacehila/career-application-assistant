import { mkdir,copyFile,writeFile,readFile,readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const destination=path.resolve(process.argv[2],'node_modules');
const dist=path.dirname(fileURLToPath(import.meta.resolve('@browser_use/pi')));
const project=fileURLToPath(new URL('../',import.meta.url));
// Share the schema and chronology between the WebView editor and the agent.
await build({absWorkingDir:project,entryPoints:['desktop/profile-editor.js'],bundle:true,platform:'browser',
  format:'iife',globalName:'profileEditing',target:'es2022',outfile:path.resolve(destination,'../../app/profile-editor.js')});
const lib=path.join(destination,'@browser_use/pi');
await mkdir(path.join(lib,'dist'),{recursive:true});
for(const name of ['package.json','LICENSE'])await copyFile(path.join(dist,'..',name),path.join(lib,name));
// Keep Pi's real agent, hooks, tool schemas and browser APIs. The application
// supplies its own model bridge. Do not ship the provider catalogue, research
// suite, shell/REPL worker, or a second model for context summarisation.
const result=await build({
  absWorkingDir:project,stdin:{contents:"export {BrowserUse,Page,CDP,Type} from '@browser_use/pi';",resolveDir:project},
  bundle:true,write:false,format:'esm',platform:'node',target:'node24',metafile:true,
  banner:{js:"import {createRequire as makeRequire} from 'node:module'; const require=makeRequire(import.meta.url);"},
  plugins:[{name:'careerdesk-tools',setup(builder){
    builder.onResolve({filter:/^@earendil-works\/pi-ai\/providers\/all$|^\.\/research-tools\.js$|^@earendil-works\/pi-coding-agent$/},
      ({path})=>({namespace:'excluded',path}));
    // Compaction is disabled. Conservatively bound the short opaque messages
    // by serialized length when the SDK checks its own context budget.
    builder.onLoad({filter:/.*/,namespace:'excluded'},()=>({contents:
      "function disabled(){throw Error('SDK_NOT_ENABLED')} export const estimateTokens=m=>JSON.stringify(m).length;"+
      "export {disabled as builtinModels,disabled as researchTools,disabled as generateSummaryWithUsage};"}));
  }}],
});
await writeFile(path.join(lib,'dist/index.js'),result.outputFiles[0].contents);
const notices=[];
const reader=await build({
  absWorkingDir:project,entryPoints:['windows/resume-reader.mjs'],bundle:true,format:'esm',platform:'node',
  target:'node24',metafile:true,outfile:path.resolve(destination,'../windows/resume-reader.mjs'),
  banner:{js:"import {createRequire as makeRequire} from 'node:module'; const require=makeRequire(import.meta.url);"},
});
const roots=new Set();
for(const bundle of [result,reader])for(const [file,info] of Object.entries(Object.values(bundle.metafile.outputs)[0].inputs)){
  if(!info.bytesInOutput || !file.startsWith('node_modules/'))continue;
  const index=file.lastIndexOf('node_modules/')+'node_modules/'.length;
  const parts=file.slice(index).split('/');
  roots.add(file.slice(0,index)+parts.slice(0,parts[0].startsWith('@')?2:1).join('/'));
}
for(const root of [...roots].sort()){
  const dir=path.join(project,root);
  const pkg=JSON.parse(await readFile(path.join(dir,'package.json'),'utf8'));
  const names=(await readdir(dir)).filter(name=>/^(?:licen[sc]e|copying|notice)(?:[.-].+)?$/iu.test(name));
  notices.push(pkg.name+' '+pkg.version);
  if(pkg.name==='unpdf'){
    const embedded=path.join(dir,'dist/licenses');
    for(const license of (await readdir(embedded)).sort())notices.push(license,await readFile(path.join(embedded,license),'utf8'));
  }
  if(!names.length && pkg.name==='saxes' && pkg.version==='5.0.1' && pkg.license==='ISC'){
    const license=await readFile(process.argv[3],'utf8');
    if(!license.includes('Copyright (c) Contributors'))throw Error('Unexpected saxes license');
    notices.push(license);continue;
  }
  if(!names.length){
    // The 0.85.1 Pi packages declare MIT but omit the monorepo LICENSE.
    // https://github.com/earendil-works/pi/blob/v0.85.1/LICENSE
    if(!pkg.name.startsWith('@earendil-works/') || pkg.version!=='0.85.1' || pkg.license!=='MIT')
      throw Error('Missing license for '+pkg.name);
    const mit=await readFile(path.join(lib,'LICENSE'),'utf8');
    notices.push('MIT License\n\nCopyright (c) 2025 Mario Zechner\n\n'+mit.slice(mit.indexOf('Permission is hereby granted')));
  }
  for(const name of names)notices.push(await readFile(path.join(dir,name),'utf8'));
}
await writeFile(path.join(lib,'THIRD_PARTY.txt'),notices.join('\n\n'));
