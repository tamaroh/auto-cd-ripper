import {expect,test} from 'vitest';
import {mkdir,writeFile,readFile,readdir,rename,unlink} from 'node:fs/promises';
import path from 'node:path';
import {NativeRecoveryJournal,scanLegacy,manifestPin,type SuccessorConsent} from '../src/metadata/recovery-journal.js';
import {temp} from './helpers.js';
import {runProcess} from '../src/process.js';
import type {FileSnapshot} from '../src/metadata/input.js';
const signal=()=>new AbortController().signal;
async function fixture(){
  const parent=await temp(),root=path.join(parent,'fresh-root');await mkdir(root);
  const roleNames=['controller','ended','approval','once','claim','lease','source','request','rate'] as const;
  const roles=Object.fromEntries(roleNames.map(n=>[n,n+'.json'])) as Record<typeof roleNames[number],string>;
  for(const role of roleNames)await writeFile(path.join(root,roles[role]),JSON.stringify({trialId:'1'.repeat(32),approvalId:'2'.repeat(32),role,wire:'unknown',http:'unknown',clock:'unknown'}),{flag:'wx'});
  await mkdir(path.join(root,'empty'));await writeFile(path.join(root,'empty','empty.fixture'),'');
  const manifest=await scanLegacy(root,roles,signal());
  const consent:SuccessorConsent={approvalId:'3'.repeat(32),trialId:'4'.repeat(32),parentTrialId:'1'.repeat(32),manifestPin:manifestPin(manifest),reviewPin:'a'.repeat(64),userApproved:true,reviewed:true,maxGets:2,scope:'musicbrainz-exact-and-unique-release',issuedAtMs:Date.now(),expiresAtMs:Date.now()+120000};
  const guard=async(selected:string,s:AbortSignal)=>{s.throwIfAborted();if(selected!==root)throw Error('wrong root');}; // Fake ACL/boot/cooldown/reviewer attestation only.
  return {parent,root,roles,manifest,consent,guard,dir:path.join(root,'recovery-v1'),open:()=>NativeRecoveryJournal.open(root,manifest,guard,signal())};
}
test('new test-root journal preserves all legacy records and rereads a pinned non-executable receipt',async()=>{
  const f=await fixture(),j=await f.open(),before=JSON.stringify(f.manifest);
  const result=await j.prepare(f.consent,signal()) as {executable:boolean;receiptSnapshot:FileSnapshot};
  expect(result.executable).toBe(false);expect(await scanLegacy(f.root,f.roles,signal())).toEqual(f.manifest);
  expect(JSON.stringify(f.manifest)).toBe(before);expect(await readdir(f.dir)).toEqual(expect.arrayContaining(['anchor.json','gate.json','approval.json','receipt.json']));
  const reopened=await f.open();await expect(reopened.readReceipt(f.consent,signal())).rejects.toThrow('identity/pin');
  expect(await reopened.readReceipt(f.consent,signal(),result.receiptSnapshot)).toMatchObject({executable:false});
  await expect(reopened.prepare({...f.consent,approvalId:'5'.repeat(32),trialId:'6'.repeat(32)},signal())).rejects.toThrow();
});
test.each(['missing','new-file','changed','mixed-source','root-swap'])('legacy full inventory rejects %s',async kind=>{
  const f=await fixture();
  if(kind==='missing')await unlink(path.join(f.root,f.roles.once));
  if(kind==='new-file')await writeFile(path.join(f.root,'unexpected.json'),'{}');
  if(kind==='changed')await writeFile(path.join(f.root,f.roles.request),'{}');
  if(kind==='mixed-source')f.manifest.sourcePin='b'.repeat(64);
  if(kind==='root-swap'){await rename(f.root,f.root+'-old');await mkdir(f.root);}
  await expect(f.open()).rejects.toThrow();
});
test.each(['no-consent','no-review','old-approval','old-trial','wrong-parent','wrong-pin','expired','wrong-scope'])('new generation rejects %s',async kind=>{
  const f=await fixture(),j=await f.open(),a={...f.consent};
  if(kind==='no-consent')Object.assign(a,{userApproved:false});if(kind==='no-review')Object.assign(a,{reviewed:false});
  if(kind==='old-approval')a.approvalId='2'.repeat(32);if(kind==='old-trial')a.trialId=a.parentTrialId;
  if(kind==='wrong-parent')a.parentTrialId='9'.repeat(32);if(kind==='wrong-pin')a.manifestPin='c'.repeat(64);
  if(kind==='expired')a.expiresAtMs=Date.now()-1;if(kind==='wrong-scope')Object.assign(a,{scope:'retry-anywhere'});
  await expect(j.prepare(a,signal())).rejects.toThrow();expect(await readdir(f.dir)).toEqual(['anchor.json']);
});
test.each(['gate.json','approval.json','receipt.json'])('partial %s remains occupied and blocks replay/receipt acceptance',async name=>{
  const f=await fixture(),j=await f.open();await writeFile(path.join(f.dir,name),'{',{flag:'wx'});
  await expect(j.prepare(f.consent,signal())).rejects.toThrow();
  await expect(j.readReceipt(f.consent,signal())).rejects.toThrow();expect(await readFile(path.join(f.dir,name),'utf8')).toBe('{');
});
test.each(['gate.json','receipt.json','anchor.json'])('byte-identical persistent file replacement/ABA is rejected: %s',async name=>{
  const f=await fixture(),j=await f.open();await j.prepare(f.consent,signal());
  const file=path.join(f.dir,name),bytes=await readFile(file);await rename(file,path.join(f.parent,'moved-'+name));await writeFile(file,bytes,{flag:'wx'});
  if(name==='anchor.json'){
    // Anchor content alone is not enough to authenticate an old journal inode.
    await rename(f.dir,f.dir+'-old');await mkdir(f.dir);await writeFile(path.join(f.dir,name),bytes);
  }
  await expect(j.readReceipt(f.consent,signal())).rejects.toThrow();
});
test('two cooperating Node processes cannot prepare two successors in the same root',async()=>{
  const f=await fixture(),descriptor=path.join(f.parent,'fake-input.json');await f.open();
  await writeFile(descriptor,JSON.stringify({root:f.root,manifest:f.manifest,consent:f.consent}));
  const code=`const fs=require('node:fs');(async()=>{try{const x=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));const m=await import(process.argv[2]);const s=new AbortController().signal;const j=await m.NativeRecoveryJournal.open(x.root,x.manifest,async()=>{},s);await j.prepare({...x.consent,approvalId:process.argv[3].repeat(32),trialId:process.argv[4].repeat(32)},s);console.log('prepared');}catch{process.exitCode=1;}})()`;
  const module=path.resolve('dist/metadata/recovery-journal.js');
  const results=await Promise.all([['5','6'],['7','8']].map(([a,b])=>runProcess({executable:process.execPath,args:['-e',code,descriptor,'file:///'+module.replaceAll('\\','/'),a!,b!],timeoutMs:10000})));
  expect(results.filter(r=>r.code===0)).toHaveLength(1);expect(await scanLegacy(f.root,f.roles,signal())).toEqual(f.manifest);
});
test('guard rejects before creation; cancellation stops preparation and never removes old lease',async()=>{
  const f=await fixture(),c=new AbortController();
  await expect(NativeRecoveryJournal.open(f.root,f.manifest,async()=>{throw Error('boot/ACL unknown');},signal())).rejects.toThrow();
  expect(await readdir(f.root)).not.toContain('recovery-v1');
  const j=await NativeRecoveryJournal.open(f.root,f.manifest,async()=>{if(c.signal.aborted)throw Error('cancel');},signal());c.abort();
  await expect(j.prepare(f.consent,c.signal)).rejects.toThrow();expect(await readdir(f.dir)).toEqual(['anchor.json']);
  expect(await readFile(path.join(f.root,f.roles.lease),'utf8')).toContain('unknown');
});
test('cancel after the root-global gate retains the reservation and never appends approval or receipt',async()=>{
  const f=await fixture(),c=new AbortController();
  const j=await NativeRecoveryJournal.open(f.root,f.manifest,async()=>{
    try{if((await readdir(f.dir)).includes('gate.json'))c.abort('cancel');}catch{/* Directory not yet created. */}
    c.signal.throwIfAborted();
  },c.signal);
  await expect(j.prepare(f.consent,c.signal)).rejects.toThrow();expect((await readdir(f.dir)).sort()).toEqual(['anchor.json','gate.json']);
  expect(await scanLegacy(f.root,f.roles,signal())).toEqual(f.manifest);
});
