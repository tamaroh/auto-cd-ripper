import {expect,test} from 'vitest';import {readFile,writeFile,mkdir,readdir,lstat,link} from 'node:fs/promises';import path from 'node:path';import {EventEmitter} from 'node:events';
import {setup} from './observation-fixture.js';import {digest} from '../src/metadata/private-store.js';import {bindInput} from '../src/metadata/input.js';import {scanLegacy,manifestPin} from '../src/metadata/recovery-journal.js';
import {fixedObservationEntry,observationPlanPin} from '../src/metadata/observation-entry.js';import {runObservationPhase,OBSERVATION_RECEIPT,type ObservationPlan,type ObservationAction,type ObservationWrapperPorts} from '../src/metadata/observation-wrapper.js';
import {OBSERVATION_CHECKPOINT} from '../src/metadata/observation-checkpoint.js';import {probeObservationOwners} from '../src/metadata/observation-owners.js';import {normalProcess} from './helpers.js';
import {runProcess} from '../src/process.js';
async function fixture(){
  const f=await setup(),parent=path.dirname(f.root),compiled=path.join(parent,'compiled');await mkdir(compiled);await mkdir(path.join(compiled,'metadata'));
  const file=path.join(compiled,'metadata','observation-wrapper.js');await writeFile(file,'export {}; // synthetic loader identity only');
  const runner=path.join(parent,'fake-node.exe'),ps=path.join(parent,'fake-powershell.exe');await writeFile(runner,'fake node');await writeFile(ps,'fake ps');
  const hash=async(p:string)=>digest(await readFile(p)),pointer=path.join(parent,'pointer.json');await writeFile(pointer,JSON.stringify({ready:true,root:f.root,trialState:'consumed-recovery',automaticRetry:false}));
  const plan:ObservationPlan={version:1,id:'1'.repeat(32),pointerFile:pointer,pointerSHA256:await hash(pointer),trust:{rootPin:f.binding.manifest.rootPin,sessionSHA256:'a'.repeat(64),requestSHA256:f.binding.requestSHA256},legacyManifestPin:manifestPin(f.binding.manifest),sourceBindingPin:f.binding.sourceBindingPin,
    runner:{file:runner,sha256:await hash(runner)},powershell:{file:ps,sha256:await hash(ps)},compiled:{directory:compiled,files:[{relative:'metadata/observation-wrapper.js',sha256:await hash(file)}]},ownerScripts:[path.join(compiled,'metadata','observation-entry.js')],cooperativeScopeReviewed:true};
  const ports:ObservationWrapperPorts={guard:f.ports.guard,fileGuard:async(p,s)=>{s.throwIfAborted();await lstat(p);},observe:f.ports.observe,owners:async()=>({otherOwners:false,pendingWrites:0}),inspectLegacy:async(r,t,s,artifacts)=>{
    if(r!==f.root||t.rootPin!==plan.trust.rootPin)throw Error('root');return {manifest:await scanLegacy(r,f.binding.manifest.roles,s,false,artifacts,artifacts),bound:await bindInput(f.binding.requestFile,f.binding.requestSHA256,s)};
  }};
  const approval=()=>({planSHA256:observationPlanPin(plan),scope:'observation-checkpoint-and-postrestart-read' as const,userApproved:true as const,reviewed:true as const});
  let loads=0;const events=new EventEmitter();const run=(action:ObservationAction,a=approval())=>fixedObservationEntry(action,plan,a,async()=>{loads++;return {runObservationPhase:(act,p,auth,s)=>runObservationPhase(act,p,auth,s,ports)};},events);
  return {...f,plan,ports,run,approval,events,pointer,compiledFile:file,loads:()=>loads};
}
test('fixed entry captures two artifacts, retains checkpoint pin privately, then verifies read-only after fake Restart',async()=>{
  const f=await fixture(),old=await Promise.all(f.binding.manifest.files.map(v=>readFile(path.join(f.root,v.file))));
  expect(await f.run('capture')).toMatchObject({status:'checkpoint-prepared',checkpoint:'complete',receipt:'complete',sourceUnchanged:true,queryAllowed:false,hourWaitProven:false});
  expect((await readdir(f.root)).filter(n=>!f.binding.manifest.files.some(v=>v.file===n)).sort()).toEqual([OBSERVATION_CHECKPOINT,OBSERVATION_RECEIPT].sort());
  const before=await Promise.all((await readdir(f.root)).map(async n=>[n,await readFile(path.join(f.root,n))] as const));
  expect(await f.run('verify')).toMatchObject({status:'restart-verified',afterRestartMatched:true,sourceUnchanged:true,queryAllowed:false,hourWaitProven:false});
  for(const [n,b] of before)expect(await readFile(path.join(f.root,n))).toEqual(b);
  for(const [i,v] of f.binding.manifest.files.entries())expect(await readFile(path.join(f.root,v.file))).toEqual(old[i]);
  expect(f.loads()).toBe(2);expect(f.events.listenerCount('SIGINT')).toBe(0);
});
test('public launcher template is disabled before input access and ignores path/environment-style arguments',async()=>{
  const r=await runProcess({executable:process.execPath,args:[path.resolve('scripts/observation-fixed.mjs'),'capture','--root','invented-private'],timeoutMs:5000});
  expect(r.code).toBe(1);expect(r.stderr).toBe('');expect(JSON.parse(r.stdout)).toEqual({status:'disabled-pending-review',queryAllowed:false});
});
test.each(['approval','code','runner','unknown-js','pointer','cooperative-scope'])('fixed entry rejects %s before checkpoint writes',async kind=>{
  const f=await fixture(),a=f.approval();if(kind==='approval')a.planSHA256='0'.repeat(64);if(kind==='code')await writeFile(f.compiledFile,'changed');if(kind==='runner')await writeFile(f.plan.runner.file,'changed');if(kind==='unknown-js')await writeFile(path.join(f.plan.compiled.directory,'extra.js'),'unknown');if(kind==='pointer')await writeFile(f.pointer,'{}');if(kind==='cooperative-scope')Object.assign(f.plan,{cooperativeScopeReviewed:false});
  expect((await f.run('capture',a)).status).toBe('failed');expect(await readdir(f.root)).not.toContain(OBSERVATION_RECEIPT);
  if(kind!=='pointer')expect(f.loads()).toBe(0);
});
test.each(['receipt-partial','receipt-whitespace','checkpoint-changed','related-tree','owner-unknown','fast-startup'])('verify rejects %s without rewriting artifacts',async kind=>{
  const f=await fixture();expect((await f.run('capture')).status).toBe('checkpoint-prepared');
  const receipt=path.join(f.root,OBSERVATION_RECEIPT),checkpoint=path.join(f.root,OBSERVATION_CHECKPOINT);
  if(kind==='receipt-partial')await writeFile(receipt,'{');if(kind==='receipt-whitespace')await writeFile(receipt,(await readFile(receipt,'utf8'))+' ');if(kind==='checkpoint-changed')await writeFile(checkpoint,'{}');
  if(kind==='related-tree')await writeFile(path.join(f.source,'new-log.txt'),'invented change');if(kind==='owner-unknown')f.ports.owners=async()=>{throw Error('unknown private owner');};
  if(kind==='fast-startup'){const sample=f.ports.observe;f.ports.observe=async(s,p)=>{const v=await sample(s,p);if(p!==null)v.boot.bootType=1;return v;};}
  const bytes=await readFile(receipt);expect((await f.run('verify')).status).toBe('failed');expect(await readFile(receipt)).toEqual(bytes);
});
test('capture duplicate and race cannot overwrite checkpoint/receipt; SIGINT retains a partial reservation',async()=>{
  const f=await fixture(),r=await Promise.all([f.run('capture'),f.run('capture')]);expect(r.filter(v=>v.status==='checkpoint-prepared')).toHaveLength(1);
  const receipt=await readFile(path.join(f.root,OBSERVATION_RECEIPT));expect((await f.run('capture')).status).toBe('failed');expect(await readFile(path.join(f.root,OBSERVATION_RECEIPT))).toEqual(receipt);
  const g=await fixture();g.ports.observe=async()=>{g.events.emit('SIGINT');return new Promise(()=>{});};
  expect(await g.run('capture')).toMatchObject({status:'stopped',receipt:'reserved-partial',queryAllowed:false});expect((await lstat(path.join(g.root,OBSERVATION_RECEIPT))).size).toBe(0);expect(g.events.listenerCount('SIGINT')).toBe(0);
});
test('pinned binary hardlinks are allowed while linked compiled code remains rejected',async()=>{
  const f=await fixture();await link(f.plan.powershell.file,path.join(path.dirname(f.root),'binary-alias.exe'));expect((await f.run('capture')).status).toBe('checkpoint-prepared');
  const g=await fixture();await link(g.compiledFile,path.join(path.dirname(g.root),'code-alias.js'));expect((await g.run('capture')).status).toBe('failed');expect(g.loads()).toBe(0);
});
test('failure in final preservation cannot expose a successful restart proof flag',async()=>{
  const f=await fixture();expect((await f.run('capture')).status).toBe('checkpoint-prepared');const inspect=f.ports.inspectLegacy;let calls=0;
  f.ports.inspectLegacy=async(...args)=>{if(++calls===2)throw Error('final unknown');return inspect(...args);};
  expect(await f.run('verify')).toMatchObject({status:'failed',afterRestartMatched:false,sourceUnchanged:null,queryAllowed:false});
});
const ownerScope=()=>({node:'C:\\App\\node.exe',scripts:['C:\\App\\observer.mjs'],files:['C:\\Private\\fixture.json'],selfPid:7});
test('scoped owner adapter filters server-side and probes only fixed target handles, returning no process metadata',async()=>{
  const script:string[]=[],value={version:1,relatedAbsent:true,targetSharingClean:true,scopeComplete:true};
  expect(await probeObservationOwners(async o=>{expect(o.timeoutMs).toBe(30000);script.push(Buffer.from(o.args.at(-1)!,'base64').toString('utf16le'));return {...normalProcess,stdout:JSON.stringify(value)};},'C:\\Windows\\PowerShell.exe',ownerScope(),new AbortController().signal)).toEqual({otherOwners:false,pendingWrites:0});
  expect(script[0]).toContain('Get-CimInstance Win32_Process -Filter $filter -Property ProcessId');expect(script[0]).toContain('[IO.FileAccess]::Read,[IO.FileShare]::None');expect(script[0]).not.toMatch(/Get-Process|Restart-|Set-|Select-Object \*/);
});
test.each(['denied','unclosed','related','oversize','scope'])('owner adapter fails closed: %s',async kind=>{
  const scope=ownerScope();if(kind==='scope')scope.scripts=['C:\\Unsupported_Name\\observer.mjs'];let calls=0;
  await expect(probeObservationOwners(async()=>{calls++;return {...normalProcess,code:kind==='denied'?1:0,safeToReleaseLock:kind!=='unclosed',stdout:kind==='oversize'?' '.repeat(513):JSON.stringify({version:1,relatedAbsent:kind!=='related',targetSharingClean:true,scopeComplete:true})};},'C:\\Windows\\PowerShell.exe',scope,new AbortController().signal)).rejects.toThrow();if(kind==='scope')expect(calls).toBe(0);
});
