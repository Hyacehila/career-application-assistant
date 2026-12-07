import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
const require=createRequire(import.meta.url);
const fromCli=createRequire(require.resolve('agent-browser/package.json'));
const binary=path.join(path.dirname(fromCli.resolve('@agent-browser/cli-win32-x64-msvc/package.json')),'bin','agent-browser.exe');

export function vercelClient(endpoint,targetId){
  const session='career-'+process.pid+'-'+targetId.toLowerCase();
  async function call(args,input){
    return new Promise((resolve,reject)=>{
      const child=spawn(binary,['--session',session,'--json',...args],{windowsHide:true,stdio:['pipe','pipe','ignore']});
      let output='';
      const timer=setTimeout(()=>child.kill(),25000);
      child.stdout.setEncoding('utf8').on('data',text=>{output+=text;if(output.length>4000000)child.kill();});
      child.on('error',()=>{clearTimeout(timer);reject(Error('VERCEL_START'));});
      child.on('close',code=>{clearTimeout(timer);
        try{const data=JSON.parse(output);if(code || data.success===false)throw Error();resolve(data.data??data);}
        catch{reject(Error('VERCEL_COMMAND'));}});
      child.stdin.on('error',()=>{});child.stdin.end(input?JSON.stringify(input):undefined);
    });
  }
  return {async bind(){await call(['--cdp',endpoint,'tab',targetId]);await call(['--pin-tab','get','url']);},
    async snapshot(){return call(['snapshot','-c']);},
    async act(args){return call(['batch','--bail','--omit-command'],[args]);},
    async close(){await call(['close']).catch(()=>{});}};
}
