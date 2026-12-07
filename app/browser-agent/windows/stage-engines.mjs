import { createRequire } from 'node:module';
import { mkdir,copyFile,cp,writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const destination=path.resolve(process.argv[2],'node_modules');
const require=createRequire(import.meta.url);
const cli=path.dirname(require.resolve('agent-browser/package.json'));
const native=path.dirname(createRequire(path.join(cli,'package.json')).resolve('@agent-browser/cli-win32-x64-msvc/package.json'));
const target=path.join(destination,'agent-browser');
await mkdir(target,{recursive:true});
for(const name of ['package.json','LICENSE'])await copyFile(path.join(cli,name),path.join(target,name));
await cp(path.join(cli,'cli'),path.join(target,'cli'),{recursive:true});
await cp(native,path.join(destination,'@agent-browser/cli-win32-x64-msvc'),{recursive:true,filter:src=>path.basename(src)!=='node_modules'});
// The application uses the official SDK's Page and CDP APIs. These modules
// and their relative imports use only Node built-ins; the Pi REPL is not shipped.
const dist=path.dirname(fileURLToPath(import.meta.resolve('@browser_use/pi')));
const lib=path.join(destination,'@browser_use/pi');
await mkdir(path.join(lib,'dist'),{recursive:true});
for(const name of ['page.js','cdp.js','protocol.js','browser.js'])await copyFile(path.join(dist,name),path.join(lib,'dist',name));
for(const name of ['package.json','LICENSE'])await copyFile(path.join(dist,'..',name),path.join(lib,name));
await writeFile(path.join(lib,'dist/index.js'),"export {Page} from './page.js';\nexport {CDP} from './cdp.js';\n");
