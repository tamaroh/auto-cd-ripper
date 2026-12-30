import {lstat,open,readFile,readdir} from 'node:fs/promises';
import path from 'node:path';
import {bindInput,assertUnchanged,snapshot,object,type MetadataInput} from './input.js';
import {plain,digest} from './private-store.js';
import {strictJson} from './http.js';
import {scanLegacy,manifestPin,type LegacyManifest} from './recovery-journal.js';
import {validateBoot,type BootObservation,type BootCheckpoint} from './restart-proof.js';
import {rootEvidence} from './root-policy.js';
import {exactRequest} from './http.js';

export const LEGACY_HEAD='bcac8f3c631f8e470932363bf3a445b0a47d5000';
export const CHECKPOINT_FILE='boot-checkpoint-v1.json';
const scope='musicbrainz-same-disc-once',oldApproval='user-A-2026-12-30-0848JST';
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const hash=(v:unknown)=>{if(typeof v!=='string'||!/^[a-f0-9]{64}$/.test(v))throw Error('Explicit pin required');};
function schema(v:unknown,keys:string[]):Record<string,unknown>{const r=object(v);if(!same(Object.keys(r).sort(),keys.sort()))throw Error('Unsupported legacy schema');return r;}
export interface LegacyTrust {rootPin:string;sessionSHA256:string;requestSHA256:string}
export type ReadOnlyRootGuard=(root:string,signal:AbortSignal)=>Promise<void>;
export interface ImportedLegacy {manifest:LegacyManifest;bound:MetadataInput;controllerMs:number;endedMs:number;legacyEvidencePin:string;rateNotBefore:number;history:{wire:'unknown';http:'unknown';clock:'unknown';wireUpperBound:1;retryAfterBoundKnown:false}}
async function json(file:string,signal:AbortSignal):Promise<Record<string,unknown>|unknown[]>{
  const a=await snapshot(file,signal);if(a.bytes>262144)throw Error('Legacy record limit');
  const value=strictJson(await readFile(file,{signal}));if(!same(a,await snapshot(file,signal)))throw Error('Legacy record changed');
  return value as Record<string,unknown>|unknown[];
}
/** Exact failed-once bcac8f3 layout only. No trialId/timestamps are invented inside legacy records. */
export async function importLegacy(root:string,trust:LegacyTrust,guard:ReadOnlyRootGuard,signal:AbortSignal,withCheckpoint=false,withObservationArtifacts=false):Promise<ImportedLegacy>{
  schema(trust,['rootPin','sessionSHA256','requestSHA256']);Object.values(trust).forEach(hash);signal.throwIfAborted();await guard(root,signal);await plain(root);
  const rootNames=await readdir(root);
  if(rootNames.includes('trial-controller-stopped.json'))throw Error('Stopped/partial controller requires separate review');
  if(!withCheckpoint&&(rootNames.includes(CHECKPOINT_FILE)||rootNames.includes('recovery-v1')))throw Error('Existing checkpoint/journal retained');
  const read=(p:string)=>json(path.join(root,p),signal);
  const marker=schema(await read('metadata-root.json'),['version','device','inode']),rootStat=await lstat(root,{bigint:true});
  if(marker.version!==1||marker.device!==String(rootStat.dev)||marker.inode!==String(rootStat.ino))throw Error('Root identity mismatch');
  if(digest(JSON.stringify([root.toLowerCase(),String(rootStat.dev),String(rootStat.ino)]))!==trust.rootPin)throw Error('Fixed root pin mismatch');
  const session=schema(await read('session.json'),['version','scope','root','maxGets','approval','requestFile','requestSHA256','contextSHA256']);
  if((await snapshot(path.join(root,'session.json'),signal)).sha256!==trust.sessionSHA256||session.version!==1||session.scope!==scope||session.root!==root||session.maxGets!==2||session.approval!==oldApproval||session.requestSHA256!==trust.requestSHA256||typeof session.requestFile!=='string')throw Error('Session/root/request pin mismatch');
  const relative=path.relative(root,session.requestFile).split(path.sep).join('/');
  if(!/^requests\/metadata-[A-Za-z0-9]+\/request\.json$/.test(relative))throw Error('Prepared request escapes root');
  const context=schema(await read('context.json'),['version','scope','root','maxGets','approval','sourceJob','validationJob']);
  if(digest(await readFile(path.join(root,'context.json'),{signal}))!==session.contextSHA256||context.version!==1||context.scope!==scope||context.root!==root||context.maxGets!==2||context.approval!==oldApproval)throw Error('Legacy context mismatch');
  const controller=schema(await read('trial-controller.json'),['version','reviewedHead','scope','sessionSHA256','maxGets']);
  const preflight=schema(await read('trial-preflight.json'),['version','reviewedHead','rootPrivate','sourceBefore','compiledRuntimeMatches','sessionSHA256']);
  const approval=schema(await read('review-release.json'),['version','scope','sessionSHA256','reviewed','maxGets']);
  const once=schema(await read('run-once.json'),['version','scope','sessionSHA256','maxGets']);
  for(const r of [controller,approval,once])if(r.version!==1||r.scope!==scope||r.sessionSHA256!==trust.sessionSHA256||r.maxGets!==2)throw Error('Legacy approval/once/controller mismatch');
  if(controller.reviewedHead!==LEGACY_HEAD||preflight.version!==1||preflight.reviewedHead!==LEGACY_HEAD||preflight.sessionSHA256!==trust.sessionSHA256||preflight.rootPrivate!==true||preflight.compiledRuntimeMatches!==true||approval.reviewed!==true)throw Error('Reviewed provenance unavailable');
  const ended=schema(await read('trial-native-process.json'),['code','signal','termination','stdout','stderr','error','pid','processState','drainComplete','safeToReleaseLock']);
  if(ended.code!==1||ended.signal!==null||ended.termination!=='none'||ended.error!==null||!Number.isSafeInteger(ended.pid)||Number(ended.pid)<=0||ended.processState!=='exited'||ended.drainComplete!==true||ended.safeToReleaseLock!==true||typeof ended.stdout!=='string'||typeof ended.stderr!=='string')throw Error('Parent exit evidence incomplete');
  const summary=object(await read('trial-summary-private.json'));
  const summaryKeys=['preflightPassed','reviewedHead','trialInvoked','getCount','confirmedHttpResponses','requestIntentCount','httpStatuses','releaseCandidateCount','mediumCandidateCount','resolution','preserved','originalUnchanged','exit','external','ctdb','publicationImplemented','processKnownClosed','getCountExact','getCountUpperBound','failureMarker','recoveryMarker','musicBrainzLeaseRetained','receiptReadable','stage'];
  schema(summary,summaryKeys);
  if(summary.reviewedHead!==LEGACY_HEAD||summary.preflightPassed!==true||summary.trialInvoked!==true||summary.processKnownClosed!==true||summary.originalUnchanged!==true||summary.preserved!==true||summary.stage!=='finished'||summary.exit!==1||summary.resolution!=='unavailable'||summary.getCount!==null||summary.getCountExact!==false||summary.getCountUpperBound!==1||summary.requestIntentCount!==1||summary.confirmedHttpResponses!==0||!same(summary.httpStatuses,[])||summary.failureMarker!==false||summary.recoveryMarker!==true||summary.musicBrainzLeaseRetained!==true||summary.receiptReadable!==false||summary.external!=='not-run'||summary.ctdb!=='not-run'||summary.publicationImplemented!==false)throw Error('Unsupported/incomplete legacy outcome');
  const request=schema(await json(session.requestFile,signal),['version','toc','sourceJob','validationJob','sourceManifests','validationManifests']);
  if(request.version!==1||request.sourceJob!==context.sourceJob||request.validationJob!==context.validationJob)throw Error('Source/validation mix');
  const bound=await bindInput(session.requestFile,trust.requestSHA256,signal);
  if(bound.identity.toc.tracks.length!==11||!same(preflight.sourceBefore,bound.files))throw Error('Preflight/source snapshots mismatch');
  const prep=path.dirname(relative),prepDir=path.join(root,prep);
  if(!same(await readdir(path.join(root,'requests')),[path.basename(prepDir)]))throw Error('One prepared request required');
  if(!same((await readdir(prepDir)).sort(),['invocation.json','prepared.json','request.json','root-policy.json','verified-input.json'])||!same(await read(prep+'/verified-input.json'),bound.files))throw Error('Preparation inventory mismatch');
  const prepared=schema(await read(prep+'/prepared.json'),['version','status','requestSHA256']);
  if(prepared.version!==1||prepared.status!=='prepared-private'||prepared.requestSHA256!==trust.requestSHA256)throw Error('Preparation receipt mismatch');
  rootEvidence(await read(prep+'/root-policy.json'));
  if(!same(await read(prep+'/invocation.json'),{args:['metadata','--request',session.requestFile,'--request-sha256',trust.requestSHA256,'--private-root',root],liveEnabled:false}))throw Error('Prepared invocation mismatch');
  const jobs=await readdir(path.join(root,'jobs'));if(jobs.length!==1||!/^metadata-[A-Za-z0-9]+$/.test(jobs[0]!))throw Error('One legacy job required');
  const job='jobs/'+jobs[0],files=(await readdir(path.join(root,job))).sort();
  if(!same(files,['after.json','before.json','candidate.json','intent-1.json','recovery-required.json','request.json','response-1.json','result.json','root-policy.json']))throw Error('Incomplete/unknown legacy job inventory');
  const jobRequest=schema(await read(job+'/request.json'),['requestFile','requestSHA256','source','validation','toc','storageReadOffsetSamples','external','ctdb','publicationImplemented']);
  if(jobRequest.requestFile!==session.requestFile||jobRequest.requestSHA256!==trust.requestSHA256||jobRequest.source!==bound.source||jobRequest.validation!==bound.validation||!same(jobRequest.toc,bound.identity.toc)||jobRequest.storageReadOffsetSamples!==0||jobRequest.external!=='not-run'||jobRequest.ctdb!=='not-run'||jobRequest.publicationImplemented!==false||!same(await read(job+'/before.json'),bound.files)||!same(await read(job+'/after.json'),bound.files))throw Error('Job/source/request binding failed');
  const claims=await readdir(path.join(root,'claims')),claim='claims/'+bound.claim+'.json';
  if(!same(claims,[bound.claim+'.json'])||!same(await read(claim),{jobDirectory:path.join(root,job)}))throw Error('Claim formula/target mismatch');
  const lease=schema(await read('control/musicbrainz.lease'),['token','pid']),rate=schema(await read('control/rate.json'),['notBefore']);
  if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(String(lease.token))||lease.pid!==ended.pid||!Number.isSafeInteger(rate.notBefore)||Number(rate.notBefore)<0||!same((await readdir(path.join(root,'control'))).sort(),['musicbrainz.lease','rate.json']))throw Error('Lease/rate identity or inventory unknown');
  if(!same(await read(job+'/recovery-required.json'),{status:'recovery-required',leaseRetained:true}))throw Error('Recovery state missing');
  rootEvidence(await read(job+'/root-policy.json'));
  const fixed=exactRequest(bound.identity.id),intent=schema(await read(job+'/intent-1.json'),['request','at']);
  if(!same(intent.request,fixed)||typeof intent.at!=='string'||!Number.isFinite(Date.parse(intent.at)))throw Error('Intent/request schema mismatch');
  const response=schema(await read(job+'/response-1.json'),['request','sent','status','bodyBase64','bytes','sha256']);
  if(!same(response.request,fixed)||response.sent!==true||response.status!==null||response.bodyBase64!==''||response.bytes!==0||response.sha256!==digest(''))throw Error('Unsupported legacy response envelope; payload not decoded');
  const candidate=schema(await read(job+'/candidate.json'),['resolution','ioUncertain','provisional']),r=schema(candidate.resolution,['status','lookupKind','selected','detailRequired','releaseCandidates','mediumCandidates','issues','ripVerification','tagWritingImplemented','publicationImplemented']);
  if(candidate.ioUncertain!==true||candidate.provisional!==true||r.status!=='unavailable'||r.lookupKind!=='exact-discid'||r.selected!==null||r.detailRequired!==false||!same(r.releaseCandidates,[])||!same(r.mediumCandidates,[])||!Array.isArray(r.issues)||!r.issues.every(v=>typeof v==='string')||r.ripVerification!=='review-required'||r.tagWritingImplemented!==false||r.publicationImplemented!==false)throw Error('Unsupported legacy candidate state');
  const result=schema(await read(job+'/result.json'),['kind','status','candidateStatus','sourceUnchanged','external','ctdb','publicationImplemented']);
  if(result.kind!=='metadata'||result.status!=='failed'||result.candidateStatus!=='unavailable'||result.sourceUnchanged!==true||result.external!=='not-run'||result.ctdb!=='not-run'||result.publicationImplemented!==false)throw Error('Unsupported legacy result');
  const roles={controller:'trial-controller.json',ended:'trial-native-process.json',approval:'review-release.json',once:'run-once.json',claim,lease:'control/musicbrainz.lease',source:'trial-preflight.json',request:relative,rate:'control/rate.json'};
  const manifest=await scanLegacy(root,roles,signal,withCheckpoint,withObservationArtifacts,withObservationArtifacts);if(manifest.rootPin!==trust.rootPin)throw Error('Fixed root pin mismatch');
  await assertUnchanged(bound,signal);await guard(root,signal);
  const time=(name:string)=>Number(BigInt(manifest.files.find(f=>f.file===name)!.modified)/1_000_000n);
  return {manifest,bound,controllerMs:time(roles.controller),endedMs:time(roles.ended),legacyEvidencePin:manifestPin(manifest),rateNotBefore:Number(rate.notBefore),history:{wire:'unknown',http:'unknown',clock:'unknown',wireUpperBound:1,retryAfterBoundKnown:false}};
}

interface Identity {device:string;inode:string;birth:string}
const identity=(s:Awaited<ReturnType<typeof lstat>>):Identity=>({device:String(s.dev),inode:String(s.ino),birth:String(s.birthtimeMs)});
export interface CheckpointPorts {guard:ReadOnlyRootGuard;observeInitial:(signal:AbortSignal)=>Promise<BootObservation>}
function payloadOf(legacy:ImportedLegacy,boot:BootObservation,trust:LegacyTrust){
  validateBoot(boot);
  if(boot.priorStartRecord!==0||boot.priorStartMs!==0||boot.bootMs>legacy.controllerMs||legacy.controllerMs>legacy.endedMs||legacy.endedMs>boot.observedMs)throw Error('Initial boot/controller/end/clock order unproven');
  const checkpoint:BootCheckpoint={startRecord:boot.startRecord,bootRecord:boot.bootRecord,bootMs:boot.bootMs,observedMs:boot.observedMs,controllerMs:legacy.controllerMs,endedMs:legacy.endedMs,inventoryPin:legacy.legacyEvidencePin,trusted:true,clockState:'verified',bootType:0};
  return {trust,checkpoint,boot,manifest:legacy.manifest,sourceBindingPin:digest(JSON.stringify(legacy.bound.files)),history:legacy.history};
}
/** One new checkpoint only; never writes recovery-v1 or any existing record. No default live ports/CLI. */
export async function prepareInitialCheckpoint(root:string,trust:LegacyTrust,ports:CheckpointPorts,signal:AbortSignal):Promise<unknown>{
  signal=AbortSignal.any([signal,AbortSignal.timeout(120000)]);
  const pins=structuredClone(trust),legacy=await importLegacy(root,pins,ports.guard,signal);
  const first=await ports.observeInitial(signal);payloadOf(legacy,first,pins);signal.throwIfAborted();
  const again=await importLegacy(root,pins,ports.guard,signal),last=await ports.observeInitial(signal);signal.throwIfAborted();validateBoot(last);
  if(legacy.legacyEvidencePin!==again.legacyEvidencePin||first.bootMs!==last.bootMs||first.startRecord!==last.startRecord||first.bootRecord!==last.bootRecord||last.observedMs<first.observedMs||last.uptimeMs<first.uptimeMs||Math.abs(last.observedMs-first.observedMs-(last.uptimeMs-first.uptimeMs))>250)throw Error('Capture changed');
  const payload=payloadOf(again,last,pins),file=path.join(root,CHECKPOINT_FILE);await ports.guard(root,signal);signal.throwIfAborted();
  const h=await open(file,'wx',0o600);
  try{const record={version:1,kind:'initial-boot-checkpoint',executable:false,identity:identity(await h.stat()),payload,payloadSHA256:digest(JSON.stringify(payload))};signal.throwIfAborted();await h.writeFile(JSON.stringify(record)+'\n');await h.sync();}finally{await h.close();}
  signal.throwIfAborted();return readInitialCheckpoint(root,pins,ports.guard,signal);
}
export async function readInitialCheckpoint(root:string,trust:LegacyTrust,guard:ReadOnlyRootGuard,signal:AbortSignal):Promise<unknown>{
  signal=AbortSignal.any([signal,AbortSignal.timeout(120000)]);
  await guard(root,signal);signal.throwIfAborted();
  const file=path.join(root,CHECKPOINT_FILE),a=await snapshot(file,signal),record=schema(await json(file,signal),['version','kind','executable','identity','payload','payloadSHA256']);
  if(record.version!==1||record.kind!=='initial-boot-checkpoint'||record.executable!==false||!same(record.identity,identity(await lstat(file))))throw Error('Checkpoint identity/schema changed');
  const payload=object(record.payload),legacy=await importLegacy(root,trust,guard,signal,true),expected=payloadOf(legacy,payload.boot as BootObservation,trust);
  if(!same(payload,expected)||record.payloadSHA256!==digest(JSON.stringify(expected))||!same(a,await snapshot(file,signal)))throw Error('Checkpoint binding/readback failed');
  return record;
}
