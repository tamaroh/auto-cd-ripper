import {createHash} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {copyFile,link,mkdir,readFile,readdir,symlink,writeFile,unlink} from 'node:fs/promises';
import path from 'node:path';
import {expect,test,vi} from 'vitest';
import {metadataMain} from '../src/metadata/command.js';
import {DedicatedRoot} from '../src/metadata/root-policy.js';
import {readMetadataReceipt} from '../src/metadata/receipt.js';
import {prepareMetadataMain} from '../src/metadata/prepare.js';
import {authorizedMetadataEntry,boundedGetTrial,type AuthorizedPorts} from '../src/metadata/authorized.js';
import {snapshot,sourceNames,validationNames} from '../src/metadata/input.js';
import {digest,MetadataJob,MusicBrainzLease,directory} from '../src/metadata/private-store.js';
import {runOfflineAr} from '../src/offline-ar.js';
import {JobStore} from '../src/staging.js';
import {runProcess} from '../src/process.js';
import {exactRequest,type MbTransport} from '../src/metadata/http.js';
import {metadataFixture} from './metadata-helpers.js';
import {config,fixture,flacTools,temp} from './helpers.js';

async function setup(real=false){
  const root=await temp(),source=path.join(root,'source'),validation=path.join(root,'validation'),privateRoot=path.join(root,'private');
  const f=metadataFixture(1);await mkdir(source);await mkdir(path.join(source,'track-01'));
  const file=path.join(source,'track-01','01.flac');
  if(real)await copyFile((await fixture(44100,root)).file,file);
  else await writeFile(file,Buffer.alloc(64)); // Invented file identity + fabricated validation for unit tests, not a FLAC claim.
  const audioHash=digest(await readFile(file)),md5=createHash('md5').update(Buffer.alloc(44100*4)).digest('hex');
  const save=(dir:string,name:string,value:unknown)=>writeFile(path.join(dir,name),JSON.stringify(value));
  const tools=real?await flacTools():{flac:path.join(root,'fake-flac'),metaflac:path.join(root,'fake-metaflac')};
  if(!real){await writeFile(tools.flac,'synthetic tool identity');await writeFile(tools.metaflac,'synthetic tool identity');}
  await save(source,'request.json',{policy:'A',storageReadOffsetSamples:0,expectedToc:f.toc});
  await save(source,'inventory.json',[{path:'track-01/01.flac',bytes:(await readFile(file)).length,sha256:audioHash}]);
  await save(source,'tools.json',{flacSHA256:digest(await readFile(tools.flac)),metaflacSHA256:digest(await readFile(tools.metaflac))});
  await save(source,'result.json',{status:'review-required'});
  let validationPath=validation;
  if(real){
    const cfg=config(path.join(root,'offline')),job=await JobStore.create(cfg.stagingRoot);cfg.expectedToc=f.toc;cfg.tools={...cfg.tools,...tools};
    expect((await runOfflineAr(cfg,source,6,job)).calculationValid).toBe(true);validationPath=job.directory;
  }else{
    await mkdir(validation);
    const signal=new AbortController().signal;
    const before={manifests:await Promise.all(sourceNames.map(n=>snapshot(path.join(source,n),signal))),
      files:[await snapshot(file,signal)],tools:await Promise.all([tools.flac,tools.metaflac].map(p=>snapshot(p,signal)))};
    await save(validation,'offline-before.json',before);await save(validation,'offline-after.json',before);
    await save(validation,'offline-request.json',{inputJob:source,toc:f.toc,storageReadOffsetSamples:0,verificationOffsetSamples:6});
    await save(validation,'result.json',{kind:'offline-ar-v2',status:'review-required',calculationValid:true,ctdb:'not-run',external:{status:'not-run'},publicationImplemented:false,
      audio:[{track:1,decodeOk:true,md5Matches:true,sha256:audioHash,sampleRate:44100,bits:16,channels:2,declaredSamples:44100,decodedSamples:44100,pcmMD5:md5,streamInfoMD5:md5,errors:[]}]});
  }
  const descriptor={version:1,toc:f.toc,sourceJob:source,validationJob:validationPath,sourceManifests:{} as Record<string,string>,validationManifests:{} as Record<string,string>};
  const request=path.join(root,'request.json');
  const refresh=async()=>{
    for(const name of sourceNames)descriptor.sourceManifests[name]=digest(await readFile(path.join(source,name)));
    for(const name of validationNames)descriptor.validationManifests[name]=digest(await readFile(path.join(validationPath,name)));
    await save(root,'request.json',descriptor);
    return ['--request',request,'--request-sha256',digest(await readFile(request)),'--private-root',privateRoot];
  };
  const args=await refresh(),consoleLines:string[]=[],calls:string[]=[];
  const rootGate=new DedicatedRoot(privateRoot,async()=>({version:1,windows:true,fixedNtfs:true,ownerCurrent:true,privateDacl:true,userFullInheritance:true,ancestorsPlain:true}));
  const port:MbTransport=async p=>{
    calls.push(p.kind);const bytes=Buffer.from(JSON.stringify(p.kind==='exact-discid'?f.lookup:f.release));
    return {status:200,url:p.url,headers:{'content-type':'application/json'},body:(async function*(){yield bytes;})()};
  };
  const jobs=async()=>{try{return (await readdir(path.join(privateRoot,'jobs'))).map(n=>path.join(privateRoot,'jobs',n));}catch{return [];}};
  return {root,source,validation:validationPath,privateRoot,file,request,args,f,descriptor,refresh,save,jobs,calls,port,consoleLines,rootGate,
    run:(override:Partial<Parameters<typeof metadataMain>[1]>={})=>metadataMain(args,{rootGate,transport:port,output:s=>consoleLines.push(s),...override})};
}

test('real synthetic Phase 2 independent validation binds CLI to a separate private metadata job without source changes',async()=>{
  const s=await setup(true),before=await readFile(s.file);
  expect(await s.run()).toBe(2);expect(await readFile(s.file)).toEqual(before);
  const [job]=await s.jobs(),candidate=JSON.parse(await readFile(path.join(job!,'candidate.json'),'utf8'));
  expect(candidate.resolution.status).toBe('resolved');expect(candidate.resolution.ripVerification).toBe('review-required');
  expect(await readdir(job!)).toEqual(expect.arrayContaining(['before.json','after.json','intent-1.json','intent-2.json','response-1.json','response-2.json','result.json','completed.json']));
  const response=JSON.parse(await readFile(path.join(job!,'response-1.json'),'utf8'));
  expect(JSON.parse(Buffer.from(response.bodyBase64,'base64').toString())).toEqual(s.f.lookup);
  expect((await readdir(path.join(s.privateRoot,'control')))).not.toContain('musicbrainz.lease');
  expect(s.consoleLines.join('')).not.toMatch(/sourceJob|toc|disc|sha256|pcmMD5|release|checksums/);
  expect(s.consoleLines.join('')).not.toContain(s.root);expect(s.consoleLines.join('')).not.toContain(s.f.identity.id);
});

test('normal built CLI is sealed before reading any input, and prints no paths or hashes',async()=>{
  const secret='invented-private-path-and-hash';
  const r=await runProcess({executable:process.execPath,args:[path.resolve('dist/cli.js'),'metadata','--request',secret],timeoutMs:5000});
  expect(r.code).toBe(1);expect(r.stdout).toContain('disabled-pending-review');expect(r.stdout+r.stderr).not.toContain(secret);
});

test.each(['pin','toc','source-status','validation-status','validation-toc','manifest-mix','audio-md5','length','audio-bytes','partial','duplicate-inventory'])('reject %s before fake request',async kind=>{
  const s=await setup();
  if(kind==='pin')s.args[3]='0'.repeat(64);
  if(kind==='toc')s.descriptor.toc.leadout++;
  if(kind==='source-status')await s.save(s.source,'result.json',{status:'failed'});
  if(kind==='validation-status'||kind==='audio-md5'||kind==='length'){
    const value=JSON.parse(await readFile(path.join(s.validation,'result.json'),'utf8'));
    if(kind==='validation-status')value.calculationValid=false;
    if(kind==='audio-md5')value.audio[0].pcmMD5='f'.repeat(32);
    if(kind==='length')value.audio[0].decodedSamples=44094;
    await s.save(s.validation,'result.json',value);
  }
  if(kind==='validation-toc')await s.save(s.validation,'offline-request.json',{inputJob:s.source,toc:{},storageReadOffsetSamples:0});
  if(kind==='manifest-mix'){const other=await setup();s.descriptor.validationJob=other.validation;for(const n of validationNames)s.descriptor.validationManifests[n]=digest(await readFile(path.join(other.validation,n)));}
  if(kind==='audio-bytes')await writeFile(s.file,Buffer.alloc(65));
  if(kind==='partial')await writeFile(s.file+'.temp','partial');
  if(kind==='duplicate-inventory'){const value=JSON.parse(await readFile(path.join(s.source,'inventory.json'),'utf8'));value.push({...value[0]});await s.save(s.source,'inventory.json',value);}
  if(kind!=='pin'){
    // Refresh pins intentionally: semantic checks must reject even explicitly pinned inconsistent records.
    if(kind==='manifest-mix')await s.save(s.root,'request.json',s.descriptor);
    else s.args.splice(0,s.args.length,...await s.refresh());
    if(kind==='manifest-mix')s.args[3]=digest(await readFile(s.request));
  }
  expect(await s.run()).toBe(1);expect(s.calls).toEqual([]);
});

test('successful duplicate request is rejected without a second lookup, preserving the first job',async()=>{
  const s=await setup();expect(await s.run()).toBe(2);const first=(await s.jobs())[0]!,before=await readFile(path.join(first,'result.json'));
  expect(await s.run()).toBe(1);expect(s.calls).toHaveLength(2);
  expect(await readFile(path.join(first,'result.json'))).toEqual(before);
});

test('source mutation during response invalidates provisional outcome, preserves evidence and never tags source',async()=>{
  const s=await setup();const port:MbTransport=async(p,signal)=>{const response=await s.port(p,signal);await writeFile(s.file,Buffer.alloc(65));return response;};
  expect(await s.run({transport:port})).toBe(1);const job=(await s.jobs())[0]!;
  expect(await readdir(job)).toContain('failure.json');expect(await readdir(job)).toContain('response-1.json');
  expect(await readdir(job)).not.toContain('result.json');
});

test('failure writing response evidence keeps partial files and a failure marker; no accepted candidate',async()=>{
  const s=await setup(),original=MetadataJob.prototype.save;
  const spy=vi.spyOn(MetadataJob.prototype,'save').mockImplementation(async function(this:MetadataJob,name,value){
    if(name==='response-1.json'){await writeFile(path.join(this.directory,name),'PARTIAL',{flag:'wx'});throw new Error('injected disk error');}
    return original.call(this,name,value);
  });
  try{expect(await s.run()).toBe(1);}finally{spy.mockRestore();}
  const job=(await s.jobs())[0]!;expect(await readFile(path.join(job,'response-1.json'),'utf8')).toBe('PARTIAL');
  expect(await readdir(job)).toContain('failure.json');expect(await readdir(job)).not.toContain('candidate.json');
  expect(s.calls).toEqual(['exact-discid']);expect(await readdir(path.join(s.privateRoot,'control'))).toContain('musicbrainz.lease');
});

test('unknown fake request closure and abort retain MusicBrainz lease across a new client invocation',async()=>{
  const s=await setup(),c=new AbortController();let began:()=>void=()=>{};
  const started=new Promise<void>(r=>began=r);
  const p=s.run({signal:c.signal,transport:async()=>{began();return new Promise(()=>{});}});
  await started;c.abort();expect(await p).toBe(1); // uncertain I/O takes precedence over stopped
  const first=(await s.jobs())[0]!;
  expect(await readdir(path.join(s.privateRoot,'control'))).toContain('musicbrainz.lease');
  expect(await s.run()).toBe(1);expect(s.calls).toEqual([]);
  expect(await readdir(first)).toContain('recovery-required.json');
});

test('abort after response persistence invalidates candidate and keeps prior evidence',async()=>{
  const s=await setup(),c=new AbortController(),original=MetadataJob.prototype.save;
  const spy=vi.spyOn(MetadataJob.prototype,'save').mockImplementation(async function(this:MetadataJob,name,value){await original.call(this,name,value);if(name==='after.json')c.abort();});
  try{expect(await s.run({signal:c.signal})).toBe(3);}finally{spy.mockRestore();}
  const job=(await s.jobs())[0]!;expect(await readdir(job)).toContain('failure.json');expect(await readdir(job)).not.toContain('candidate.json');
});

test('absolute command deadline refuses a fake request that never closes',async()=>{
  const s=await setup();expect(await s.run({timeoutMs:100,transport:async()=>new Promise(()=>{})})).toBe(1);
  const jobs=await s.jobs();if(jobs.length)expect(await readdir(jobs[0]!)).toContain('failure.json');
});

test('symlink/junction source and hardlinked audio are rejected without lookup',async()=>{
  const s=await setup(),alias=path.join(s.root,'alias');await symlink(s.source,alias,'junction');
  s.descriptor.sourceJob=alias;await s.save(s.root,'request.json',s.descriptor);s.args[3]=digest(await readFile(s.request));
  expect(await s.run()).toBe(1);expect(s.calls).toEqual([]);
  const other=await setup();await link(other.file,path.join(other.root,'other-link'));
  expect(await other.run()).toBe(1);expect(other.calls).toEqual([]);
});

test('output within source/validation and a symlinked private root are rejected',async()=>{
  const s=await setup();s.args[5]=path.join(s.source,'output');expect(await s.run()).toBe(1);expect(s.calls).toEqual([]);
  s.args[5]=s.privateRoot;await mkdir(path.join(s.root,'elsewhere'));await symlink(path.join(s.root,'elsewhere'),s.privateRoot,'junction');
  expect(await s.run()).toBe(1);expect(s.calls).toEqual([]);
});

test('cooperating clients share a lease and persisted spacing; corrupt rate never permits a send',async()=>{
  const root=await temp(),control=await directory(path.join(root,'control')),first=await MusicBrainzLease.acquire(control);
  await expect(MusicBrainzLease.acquire(control)).rejects.toThrow();
  const signal=new AbortController().signal,at=Date.now();await first.reserve(signal);await first.release();
  const second=await MusicBrainzLease.acquire(control);await second.reserve(signal);
  expect(Date.now()-at).toBeGreaterThanOrEqual(1000);await second.release();
  await writeFile(path.join(control,'rate.json'),'broken');const third=await MusicBrainzLease.acquire(control);
  await expect(third.reserve(signal)).rejects.toThrow();await third.release();
});

test('separate Node process cannot acquire an existing shared MusicBrainz lease',async()=>{
  const root=await temp(),lease=await MusicBrainzLease.acquire(root);
  const script="const {MusicBrainzLease}=await import('./dist/metadata/private-store.js');try{await MusicBrainzLease.acquire(process.argv[1]);process.exitCode=0}catch{process.exitCode=7}";
  const r=await runProcess({executable:process.execPath,args:['--input-type=module','-e',script,root],timeoutMs:5000});
  expect(r.code).toBe(7);expect(r.stdout+r.stderr).toBe('');await lease.release();
});

test('service 503 persists long cooldown and retains lease for review',async()=>{
  const s=await setup();expect(await s.run({transport:async p=>({status:503,url:p.url,headers:{'retry-after':'60'},body:(async function*(){})()})})).toBe(1);
  const rate=JSON.parse(await readFile(path.join(s.privateRoot,'control','rate.json'),'utf8'));expect(rate.notBefore).toBeGreaterThan(Date.now()+59000);
  const job=(await s.jobs())[0]!,result=JSON.parse(await readFile(path.join(job,'result.json'),'utf8'));
  expect(result.candidateStatus).toBe('unavailable');expect(result.status).toBe('failed');
  expect(await readdir(path.join(s.privateRoot,'control'))).toContain('musicbrainz.lease');
});

test('ambiguous releases never start a detail request and remain review-required in the private job',async()=>{
  const s=await setup();s.f.lookup.releases.push({id:'10000000-0000-4000-8000-000000000002'});
  expect(await s.run()).toBe(2);expect(s.calls).toEqual(['exact-discid']);
  const result=JSON.parse(await readFile(path.join((await s.jobs())[0]!,'result.json'),'utf8'));expect(result.candidateStatus).toBe('ambiguous');
});

test('stop during final receipt cannot leave a usable accepted candidate',async()=>{
  const s=await setup(),c=new AbortController(),original=MetadataJob.prototype.save;
  const spy=vi.spyOn(MetadataJob.prototype,'save').mockImplementation(async function(this:MetadataJob,name,value){await original.call(this,name,value);if(name==='completed.json')c.abort();});
  try{expect(await s.run({signal:c.signal})).toBe(3);}finally{spy.mockRestore();}
  const job=(await s.jobs())[0]!;expect(await readdir(job)).toContain('failure.json');
});

test('persistent next-send gap starts after a slow response, not before preparation or request',async()=>{
  const s=await setup();let responseAt=0;
  expect(await s.run({transport:async p=>{
    await new Promise(r=>setTimeout(r,200));responseAt=Date.now();
    return {status:404,url:p.url,headers:{},body:(async function*(){})()};
  }})).toBe(2);
  const rate=JSON.parse(await readFile(path.join(s.privateRoot,'control','rate.json'),'utf8'));expect(rate.notBefore).toBeGreaterThanOrEqual(responseAt+1100);
});

test('input change during awaited send intent refuses the fake transport',async()=>{
  const s=await setup(),original=MetadataJob.prototype.save;
  const spy=vi.spyOn(MetadataJob.prototype,'save').mockImplementation(async function(this:MetadataJob,name,value){
    await original.call(this,name,value);if(name==='intent-1.json')await writeFile(s.file,Buffer.alloc(65));
  });
  try{expect(await s.run()).toBe(1);}finally{spy.mockRestore();}expect(s.calls).toEqual([]);
});

test('stop during final lease release is checked before completion receipt',async()=>{
  const s=await setup(),c=new AbortController(),original=MusicBrainzLease.prototype.release;
  const spy=vi.spyOn(MusicBrainzLease.prototype,'release').mockImplementation(async function(this:MusicBrainzLease){await original.call(this);c.abort();});
  try{expect(await s.run({signal:c.signal})).toBe(3);}finally{spy.mockRestore();}
  const names=await readdir((await s.jobs())[0]!);expect(names).toContain('failure.json');expect(names).not.toContain('completed.json');
});

test('input mutation during final evidence write is rechecked before completion receipt',async()=>{
  const s=await setup(),original=MetadataJob.prototype.save;
  const spy=vi.spyOn(MetadataJob.prototype,'save').mockImplementation(async function(this:MetadataJob,name,value){
    await original.call(this,name,value);if(name==='after.json')await writeFile(s.file,Buffer.alloc(65));
  });
  try{expect(await s.run()).toBe(1);}finally{spy.mockRestore();}
  const names=await readdir((await s.jobs())[0]!);expect(names).toContain('failure.json');expect(names).not.toContain('completed.json');
});

test('pinned private request preparation uses the same input contract and never prints its invocation',async()=>{
  const s=await setup(),lines:string[]=[];
  const args=['--source-job',s.source,'--validation-job',s.validation,'--private-root',s.privateRoot];
  expect(await prepareMetadataMain(args,{rootGate:s.rootGate,output:v=>lines.push(v)})).toBe(2);
  const [name]=await readdir(path.join(s.privateRoot,'requests')),dir=path.join(s.privateRoot,'requests',name!);
  const invocation=JSON.parse(await readFile(path.join(dir,'invocation.json'),'utf8'));
  expect(invocation.liveEnabled).toBe(false);expect(lines.join('')).not.toContain(s.root);
  expect(await metadataMain(invocation.args.slice(1),{rootGate:s.rootGate,transport:s.port,output:v=>lines.push(v)})).toBe(2);
  expect((await readMetadataReceipt((await s.jobs())[0]!)).status).toBe('resolved');
});

test('built preparation CLI is sealed before any source/root access',async()=>{
  const r=await runProcess({executable:process.execPath,args:[path.resolve('dist/cli.js'),'metadata-prepare','--source-job','invented-private'],timeoutMs:5000});
  expect(r.code).toBe(1);expect(r.stdout).toContain('disabled-pending-review');expect(r.stdout+r.stderr).not.toContain('invented-private');
});

test('response one is durably saved before detail request enters fake port',async()=>{
  const s=await setup();let checked=false;
  expect(await s.run({transport:async(p,signal)=>{
    if(p.kind==='release-detail'){
      const job=(await s.jobs())[0]!,r=JSON.parse(await readFile(path.join(job,'response-1.json'),'utf8'));
      expect(r.sha256).toBe(digest(Buffer.from(r.bodyBase64,'base64')));checked=true;
    }
    return s.port(p,signal);
  }})).toBe(2);expect(checked).toBe(true);
});

test('input mutation during persisted rate wait is rejected immediately before send',async()=>{
  const s=await setup();await s.rootGate.verify(s.privateRoot,new AbortController().signal);
  await directory(path.join(s.privateRoot,'control'));await writeFile(path.join(s.privateRoot,'control','rate.json'),JSON.stringify({notBefore:Date.now()+500}));
  const mutation=new Promise<void>((resolve,reject)=>setTimeout(()=>{writeFile(s.file,Buffer.alloc(65)).then(()=>resolve(),reject);},200));
  expect(await s.run()).toBe(1);await mutation;expect(s.calls).toEqual([]);
});

test('clock jump after fake response retains lease instead of shortening spacing',async()=>{
  const s=await setup();let spy:ReturnType<typeof vi.spyOn>|undefined;
  try{expect(await s.run({transport:async(p,signal)=>{
    const r=await s.port(p,signal),now=Date.now();spy=vi.spyOn(Date,'now').mockReturnValue(now+10000);return r;
  }})).toBe(1);}finally{spy?.mockRestore();}
  expect(s.calls).toHaveLength(1);expect(await readdir(path.join(s.privateRoot,'control'))).toContain('musicbrainz.lease');
});

test.each(['missing-response','truncated-receipt','truncated-response','missing-intent','failure','recovery','incomplete-list','candidate-resealed','missing-observation','unknown-observation-resealed','downgraded-evidence'])('receipt rejects %s even without trusting existence alone',async kind=>{
  const s=await setup();expect(await s.run()).toBe(2);const job=(await s.jobs())[0]!;
  if(kind==='missing-response')await unlink(path.join(job,'response-1.json'));
  if(kind==='missing-intent')await unlink(path.join(job,'intent-2.json'));
  if(kind==='truncated-receipt')await writeFile(path.join(job,'completed.json'),'{');
  if(kind==='truncated-response')await writeFile(path.join(job,'response-1.json'),'{');
  if(kind==='failure'||kind==='recovery')await writeFile(path.join(job,kind==='failure'?'failure.json':'recovery-required.json'),'{}');
  if(kind==='incomplete-list'){const r=JSON.parse(await readFile(path.join(job,'completed.json'),'utf8'));r.files.pop();await s.save(job,'completed.json',r);}
  if(kind==='candidate-resealed'){
    const c=JSON.parse(await readFile(path.join(job,'candidate.json'),'utf8'));c.resolution.selected.title='invented different album';await s.save(job,'candidate.json',c);
    const r=JSON.parse(await readFile(path.join(job,'completed.json'),'utf8')),b=await readFile(path.join(job,'candidate.json'));
    Object.assign(r.files.find((f:{name:string})=>f.name==='candidate.json'),{sha256:digest(b),bytes:b.length});await s.save(job,'completed.json',r);
  }
  if(kind==='missing-observation'){
    await unlink(path.join(job,'observation-1.json'));
    const r=JSON.parse(await readFile(path.join(job,'completed.json'),'utf8'));
    r.files=r.files.filter((f:{name:string})=>f.name!=='observation-1.json');await s.save(job,'completed.json',r);
  }
  if(kind==='unknown-observation-resealed'||kind==='downgraded-evidence'){
    const name=kind==='downgraded-evidence'?'response-1.json':'observation-1.json';
    const value=JSON.parse(await readFile(path.join(job,name),'utf8'));
    if(kind==='downgraded-evidence')value.formatVersion=1;else value.closure='unknown';await s.save(job,name,value);
    const r=JSON.parse(await readFile(path.join(job,'completed.json'),'utf8')),b=await readFile(path.join(job,name));
    Object.assign(r.files.find((f:{name:string})=>f.name===name),{sha256:digest(b),bytes:b.length});await s.save(job,'completed.json',r);
  }
  await expect(readMetadataReceipt(job)).rejects.toThrow();
});

async function authorizedSetup(){
  const s=await setup(),events=new EventEmitter();await s.rootGate.verify(s.privateRoot,new AbortController().signal);
  const context={version:1,scope:'musicbrainz-same-disc-once',root:s.privateRoot,sourceJob:s.source,validationJob:s.validation,maxGets:2,approval:'user-A-2026-12-30-0848JST'};
  await s.save(s.privateRoot,'context.json',context);
  const factory=vi.fn(()=>s.port),ports:AuthorizedPorts={
    rootFactory:root=>{if(root!==s.privateRoot)throw Error('not configured');return s.rootGate;},
    fileProbe:async()=>({version:1,windows:true,fixedNtfs:true,ownerCurrent:true,privateDacl:true,userFullInheritance:true,ancestorsPlain:true}),
    transportFactory:factory,output:s=>lines.push(s),
  },lines:string[]=[];
  const args=async(action:'prepare'|'run')=>{const file=path.join(s.privateRoot,action==='prepare'?'context.json':'session.json');return ['--settings',file,'--settings-sha256',digest(await readFile(file))];};
  const invoke=async(action:'prepare'|'run',override:AuthorizedPorts={})=>authorizedMetadataEntry(action,await args(action),{...ports,...override},events);
  const release=async()=>s.save(s.privateRoot,'review-release.json',{version:1,scope:context.scope,reviewed:true,sessionSHA256:(await args('run'))[3],maxGets:2});
  return {...s,events,ports,lines,factory,args,invoke,release,context};
}
test('authorized preparation produces private session; absent reviewer release never instantiates HTTP',async()=>{
  const s=await authorizedSetup();expect(await s.invoke('prepare')).toBe(2);expect(s.factory).not.toHaveBeenCalled();
  expect(await s.invoke('run')).toBe(1);expect(s.lines.join('')).toContain('held-for-review');expect(s.factory).not.toHaveBeenCalled();
  expect(s.lines.join('')).not.toContain(s.root);expect(s.lines.join('')).not.toContain(s.f.identity.id);
  expect(await readdir(s.privateRoot)).not.toContain('run-once.json');expect(s.events.listenerCount('SIGINT')).toBe(0);
});
test('review-released fake trial makes exactly two canonical GETs and cannot be replayed',async()=>{
  const s=await authorizedSetup();expect(await s.invoke('prepare')).toBe(2);await s.release();
  expect(await s.invoke('run')).toBe(2);expect(s.calls).toEqual(['exact-discid','release-detail']);expect(s.factory).toHaveBeenCalledTimes(1);
  expect(await s.invoke('run')).toBe(1);expect(s.factory).toHaveBeenCalledTimes(1);
  expect((await readMetadataReceipt((await s.jobs())[0]!)).status).toBe('resolved');
});
test.each(['scope','root','budget','endpoint','approval'])('authorized context rejects changed %s without transport',async kind=>{
  const s=await authorizedSetup(),ctx={...s.context};
  if(kind==='scope')ctx.scope='other';if(kind==='root')ctx.root=s.root;if(kind==='budget')ctx.maxGets=3;
  if(kind==='endpoint')Object.assign(ctx,{endpoint:'https://example.invalid'});if(kind==='approval')ctx.approval='not-approved';
  await s.save(s.privateRoot,'context.json',ctx);expect(await s.invoke('prepare')).toBe(1);expect(s.factory).not.toHaveBeenCalled();
});
test('wrong settings pin, file privacy or reviewer session pin prevents native factory',async()=>{
  const s=await authorizedSetup(),args=await s.args('prepare');args[3]='0'.repeat(64);
  expect(await authorizedMetadataEntry('prepare',args,s.ports,s.events)).toBe(1);
  expect(await s.invoke('prepare',{fileProbe:async()=>({version:1,windows:true,fixedNtfs:true,ownerCurrent:true,privateDacl:false,userFullInheritance:true,ancestorsPlain:true})})).toBe(1);
  expect(await s.invoke('prepare')).toBe(2);await s.release();const token=JSON.parse(await readFile(path.join(s.privateRoot,'review-release.json'),'utf8'));token.sessionSHA256='0'.repeat(64);await s.save(s.privateRoot,'review-release.json',token);
  expect(await s.invoke('run')).toBe(1);expect(s.factory).not.toHaveBeenCalled();
});
test('CLI SIGINT bridge cancels private preparation and removes its handler',async()=>{
  const s=await authorizedSetup();
  const code=await s.invoke('prepare',{fileProbe:async(...args)=>{s.events.emit('SIGINT');return s.ports.fileProbe!(...args);}});
  expect(code).toBe(3);expect(s.factory).not.toHaveBeenCalled();expect(s.events.listenerCount('SIGINT')).toBe(0);
});
test('SIGINT in fake active request retains lease and once marker, with no second GET',async()=>{
  const s=await authorizedSetup();expect(await s.invoke('prepare')).toBe(2);await s.release();let calls=0;
  expect(await s.invoke('run',{transportFactory:()=>async()=>{calls++;s.events.emit('SIGINT');return new Promise(()=>{});}})).toBe(1);
  expect(calls).toBe(1);expect(await readdir(s.privateRoot)).toContain('run-once.json');
  expect(await readdir(path.join(s.privateRoot,'control'))).toContain('musicbrainz.lease');expect(s.events.listenerCount('SIGINT')).toBe(0);
});
test('GET budget rejects a third attempt before the fake port',async()=>{
  const s=await setup(),port=boundedGetTrial(s.port),plan=exactRequest(s.f.identity.id),signal=new AbortController().signal;
  await port(plan,signal);await port(plan,signal);await expect(port(plan,signal)).rejects.toThrow('budget');expect(s.calls).toHaveLength(2);
});
test.each(['metadata-authorized-prepare','metadata-authorized-run'])('built %s rejects private invalid input without echo',async command=>{
  const r=await runProcess({executable:process.execPath,args:[path.resolve('dist/cli.js'),command,'--settings','invented-private'],timeoutMs:5000});
  expect(r.code).toBe(1);expect(r.stdout+r.stderr).not.toContain('invented-private');expect(r.stdout).toContain('failed');
});
test('canceled preparation session cannot be released if its preparation evidence failed',async()=>{
  const s=await authorizedSetup(),original=MetadataJob.prototype.save;
  const spy=vi.spyOn(MetadataJob.prototype,'save').mockImplementation(async function(this:MetadataJob,name,value){await original.call(this,name,value);if(name==='prepared.json')s.events.emit('SIGINT');});
  try{expect(await s.invoke('prepare')).toBe(3);}finally{spy.mockRestore();}
  await s.release();expect(await s.invoke('run')).toBe(1);expect(s.factory).not.toHaveBeenCalled();
});
test('parent deadline is failed rather than a user-cancel success',async()=>{
  const s=await authorizedSetup(),controller=new AbortController();controller.abort('deadline');
  expect(await s.invoke('prepare',{signal:controller.signal})).toBe(1);expect(s.events.listenerCount('SIGINT')).toBe(0);
});

test.each(['metadata-authorized-run','metadata-authorized-prepare'])('ordinary %s is resealed before opening syntactically valid private settings',async command=>{
  const root=await temp(),privateFile=path.join(root,'session.json');
  const r=await runProcess({executable:process.execPath,args:[path.resolve('dist/cli.js'),command,'--settings',privateFile,'--settings-sha256','0'.repeat(64)],timeoutMs:5000});
  expect(r.code).toBe(1);expect(r.stdout).toContain('disabled-pending-offline-review');expect(r.stdout+r.stderr).not.toContain(root);
});
