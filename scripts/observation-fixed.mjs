// Keep this public template disabled. A separately reviewed PRIVATE copy embeds {plan,approval}; never commit that copy.
import {createReadStream} from 'node:fs';import {lstat,realpath} from 'node:fs/promises';import {createHash} from 'node:crypto';import path from 'node:path';import {pathToFileURL} from 'node:url';
const REVIEWED=null; // No config-file argument, environment override or root-selection flag.
async function main(){
 const action=process.argv[2];if(!REVIEWED||process.argv.length!==3||!['capture','verify'].includes(action)){console.log(JSON.stringify({status:'disabled-pending-review',queryAllowed:false}));process.exitCode=1;return;}
 const c=new AbortController(),timer=setTimeout(()=>c.abort('deadline'),120000),cancel=()=>c.abort('cancel');process.on('SIGINT',cancel);
 try{
  const {plan,approval}=REVIEWED,bootstrap=path.join(plan.compiled.directory,'metadata','observation-entry.js');
  async function hash(file,expected,noLinks){
   c.signal.throwIfAborted();if(!path.isAbsolute(file)||path.resolve(file)!==file||(await realpath(file)).toLowerCase()!==file.toLowerCase())throw Error('path');
   const a=await lstat(file,{bigint:true});if(!a.isFile()||a.isSymbolicLink()||noLinks&&a.nlink!==1n||a.size<=0n||a.size>200000000n)throw Error('type');
   const h=createHash('sha256');for await(const b of createReadStream(file,{signal:c.signal}))h.update(b);const z=await lstat(file,{bigint:true});
   if(a.dev!==z.dev||a.ino!==z.ino||a.mtimeNs!==z.mtimeNs||a.ctimeNs!==z.ctimeNs||a.size!==z.size||h.digest('hex')!==expected)throw Error('pin');
  }
  if(process.execPath.toLowerCase()!==plan.runner.file.toLowerCase())throw Error('runner');await hash(plan.runner.file,plan.runner.sha256,false);
  const pin=plan.compiled.files.find(f=>f.relative==='metadata/observation-entry.js');if(!pin)throw Error('bootstrap');await hash(bootstrap,pin.sha256,true);
  const {fixedObservationEntry}=await import(pathToFileURL(bootstrap).href);const result=await fixedObservationEntry(action,plan,approval,undefined,process,c.signal);
  console.log(JSON.stringify(result));process.exitCode=['checkpoint-prepared','restart-verified'].includes(result.status)?2:1;
 }catch{console.log(JSON.stringify({status:c.signal.aborted?'stopped':'failed',queryAllowed:false}));process.exitCode=1;}finally{clearTimeout(timer);process.off('SIGINT',cancel);}
}
await main();
