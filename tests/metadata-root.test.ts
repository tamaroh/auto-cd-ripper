import {mkdir,readdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {expect,test,vi} from 'vitest';
import {DedicatedRoot,rootEvidence,windowsRootProbe,windowsFileProbe} from '../src/metadata/root-policy.js';
import {MusicBrainzLease} from '../src/metadata/private-store.js';
import {normalProcess,temp} from './helpers.js';
const approved={version:1,windows:true,fixedNtfs:true,ownerCurrent:true,privateDacl:true,userFullInheritance:true,ancestorsPlain:true};

test.each(['windows','fixedNtfs','ownerCurrent','privateDacl','userFullInheritance','ancestorsPlain'])('root gate fails closed on %s',async field=>{
  const parent=await temp(),root=path.join(parent,'dedicated');
  const gate=new DedicatedRoot(root,async()=>({...approved,[field]:false}));
  await expect(gate.verify(root,new AbortController().signal)).rejects.toThrow();expect(await readdir(root)).toEqual([]);
});
test.each([null,{}, {...approved,ownerCurrent:null},{...approved,sid:'invented-private-sid'}])('unknown/extra ACL output is rejected without echo',value=>{
  expect(()=>rootEvidence(value)).toThrow();
});
test('one explicit empty dedicated root is initialized once and another/nonempty root is refused',async()=>{
  const root=path.join(await temp(),'dedicated'),gate=new DedicatedRoot(root,async()=>approved),signal=new AbortController().signal;
  await gate.verify(root,signal);expect(JSON.parse(await readFile(path.join(root,'metadata-root.json'),'utf8')).version).toBe(1);
  await gate.verify(root,signal);await expect(gate.verify(path.join(root,'other'),signal)).rejects.toThrow();
  const other=path.join(await temp(),'nonempty');await mkdir(other);await writeFile(path.join(other,'existing-private'),'invented');
  await expect(new DedicatedRoot(other,async()=>approved).verify(other,signal)).rejects.toThrow('nonempty');
  expect(await readdir(other)).toEqual(['existing-private']);
});
test('changed dedicated root identity is refused rather than overwritten',async()=>{
  const root=path.join(await temp(),'dedicated'),gate=new DedicatedRoot(root,async()=>approved),signal=new AbortController().signal;
  await gate.verify(root,signal);await writeFile(path.join(root,'metadata-root.json'),'{}');
  await expect(gate.verify(root,signal)).rejects.toThrow();expect(await readFile(path.join(root,'metadata-root.json'),'utf8')).toBe('{}');
});
test('native read-only probe uses literal path, bounded process, and never emits SID/ACL text',async()=>{
  const root=await temp();let inspected=false;
  const probe=windowsRootProbe(async options=>{
    inspected=true;const script=Buffer.from(options.args.at(-1)!,'base64').toString('utf16le');
    expect(script).toContain('[IO.Directory]::GetAccessControl($target)');expect(script).not.toMatch(/Set-Acl|SetAccessControl|icacls|Remove-Item|Set-Content/);
    expect(options.timeoutMs).toBe(5000);expect(options.isolateConsole).toBe(false);expect(options.stdoutFile).toBeUndefined();
    return {...normalProcess,stdout:JSON.stringify(approved)};
  });
  if(process.platform==='win32'){expect(await probe(root,new AbortController().signal)).toEqual(approved);expect(inspected).toBe(true);}
  else await expect(probe(root,new AbortController().signal)).rejects.toThrow('Windows');
});
test.each(['partial','unknown','private-output'])('native probe rejects %s without raw errors',async kind=>{
  const root=await temp(),probe=windowsRootProbe(async()=>({...normalProcess,
    stdout:kind==='private-output'?'invented-private-sid':JSON.stringify(approved),
    ...(kind==='partial'?{drainComplete:false}:{}),...(kind==='unknown'?{safeToReleaseLock:false}:{})}));
  await expect(probe(root,new AbortController().signal)).rejects.not.toThrow('invented-private-sid');
});
test.each([10000,-10000])('clock change %i does not release a lease',async delta=>{
  const root=await temp(),lease=await MusicBrainzLease.acquire(root),now=Date.now(),spy=vi.spyOn(Date,'now').mockReturnValue(now+delta);
  try{await expect(lease.release()).rejects.toThrow('Clock');}finally{spy.mockRestore();}
  expect(await readdir(root)).toContain('musicbrainz.lease');
});

test('small forward wall correction cannot shorten monotonic same-lease rate waiting',async()=>{
  const lease=await MusicBrainzLease.acquire(await temp()),original=Date.now.bind(Date);
  await lease.cooldown(Date.now()+1100);const at=performance.now(),spy=vi.spyOn(Date,'now').mockImplementation(()=>original()+200);
  try{await lease.reserve(new AbortController().signal);expect(performance.now()-at).toBeGreaterThanOrEqual(1000);}finally{spy.mockRestore();}
  await lease.release();
});

test('file privacy probe uses read-only file ACL and applicable FullControl without propagating directory flags',async()=>{
  const root=await temp(),file=path.join(root,'empty');await writeFile(file,'');let checked=false;
  const probe=windowsFileProbe(async options=>{
    const script=Buffer.from(options.args.at(-1)!,'base64').toString('utf16le');
    expect(script).toContain('$fileMode=$true');expect(script).toContain('[IO.File]::GetAccessControl($target)');expect(script).not.toContain('SetAccessControl');checked=true;
    return {...normalProcess,stdout:JSON.stringify(approved)};
  });
  if(process.platform==='win32'){expect(await probe(file,new AbortController().signal)).toEqual(approved);expect(checked).toBe(true);}
  else await expect(probe(file,new AbortController().signal)).rejects.toThrow('Windows');
});
