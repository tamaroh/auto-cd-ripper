import {expect,test} from 'vitest';
import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';import path from 'node:path';
import {conservativeRecoverySnapshotPin,planRecovery,recordRecoveryProposal,type RecoveryContext,type RecoveryApproval,type ConservativeRecoveryPolicy,type RecoveryJournalPort} from '../src/metadata/recovery.js';
import {legacyRecoveryIds,legacyConsentPin,manifestPin,scanLegacy,NativeRecoveryJournal,type SuccessorConsent} from '../src/metadata/recovery-journal.js';
import {MusicBrainzCandidates} from '../src/metadata/client.js';import {RateGate} from '../src/metadata/http.js';import {boundedGetTrial} from '../src/metadata/authorized.js';
import {metadataFixture} from './metadata-helpers.js';import {temp} from './helpers.js';
const pin=(c:string)=>c.repeat(64),id=(c:string)=>c.repeat(32),signal=()=>new AbortController().signal;
function fixture(){
  const context:RecoveryContext={binding:{rootPin:pin('a'),sourcePin:pin('b'),requestPin:pin('c')},root:{private:true,fixedNtfs:true,unchanged:true},ledgerComplete:true,
    history:[{id:id('1'),parent:null,approvalId:id('4'),processPin:pin('d'),binding:{rootPin:pin('a'),sourcePin:pin('b'),requestPin:pin('c')},status:'failed',
      wire:{state:'unknown',upperBound:1,confirmed:null},evidence:{approval:pin('1'),failure:pin('2'),once:pin('3'),claim:pin('4'),lease:pin('5'),journal:pin('6')},cooldown:{notBeforeMs:8000,retryAfter:'unknown',clock:'unknown'}}],
    stops:[{trialId:id('1'),processPin:pin('d'),state:'confirmed-stopped',ownedIoClosed:true,pendingWrites:0,unknownOwners:false,checkedAtMs:5000}],
    clock:{instance:pin('e'),wallStartMs:9000,monoStartMs:100,wallNowMs:3609000,monoNowMs:3600100}};
  const policy:ConservativeRecoveryPolicy={kind:'conservative-unknown-response-v1',waitMs:3600000,unknownResponseRiskAccepted:true,userApproved:true,reviewed:true,
    server:{notBeforeMs:8000,retryAfterUntilMs:null,clock:'verified',explicitBlock:false,knownInstructionsComplete:true},coordination:{sameRootGate:true,otherClientsQuiescent:true}};
  const approval:RecoveryApproval={id:id('2'),trialId:id('3'),parentTrialId:id('1'),snapshotPin:conservativeRecoverySnapshotPin(context,policy),scope:'musicbrainz-exact-and-unique-release',decision:'approved-new-trial',userApproved:true,reviewed:true,maxGets:2,issuedAtMs:6000,expiresAtMs:4000000};
  return {context,policy,approval};
}
class FakeJournal implements RecoveryJournalPort {
  readonly records=new Map<string,unknown>(['once','lease','claim','failure'].map(n=>['old/'+n,{state:'retained-unknown'}]));
  constructor(readonly context:RecoveryContext,readonly policy:ConservativeRecoveryPolicy){}
  async inspect(){return structuredClone(this.context);}async inspectPolicy(){return structuredClone(this.policy);}
  async readExclusive(slot:string){if(!this.records.has(slot))throw Error('missing');return structuredClone(this.records.get(slot));}
  async appendExclusive(slot:string,value:unknown){if(this.records.has(slot))throw Error('occupied');this.records.set(slot,structuredClone(value));}
}
test('explicit one-hour new policy preserves unknown history and stays non-executable; strict old policy is unchanged',()=>{
  const f=fixture(),before=JSON.stringify(f.context);expect(()=>planRecovery(f.context,f.approval)).toThrow();
  expect(planRecovery(f.context,f.approval,f.policy)).toMatchObject({executable:false,historicalWireUnknown:true,historicalWireUpperBound:1,unknownHeaderExpiryProven:false,requestBudget:{maxGets:2,httpTimeoutMs:30000,overallTimeoutMs:120000,retry:false}});
  expect(JSON.stringify(f.context)).toBe(before);
  f.approval.issuedAtMs=f.context.clock.wallNowMs-100;expect(planRecovery(f.context,f.approval,f.policy).executable).toBe(false); // Consent after the measured hour need not restart the hour.
});
const negative:[string,(f:ReturnType<typeof fixture>)=>void][]=[
  ['no stop',f=>{f.context.stops=[];}],['I/O unknown',f=>{Object.assign(f.context.stops[0]!,{ownedIoClosed:false});}],['pending write',f=>{Object.assign(f.context.stops[0]!,{pendingWrites:1});}],
  ['missing ledger',f=>{Object.assign(f.context,{ledgerComplete:false});}],['new approval mismatch',f=>{f.approval.snapshotPin=pin('f');}],['old approval',f=>{f.approval.id=id('4');}],['old trial',f=>{f.approval.trialId=id('1');}],
  ['insufficient hour',f=>{f.context.clock.wallNowMs--;f.context.clock.monoNowMs--;}],['wait started before stop',f=>{f.context.clock.wallStartMs=4999;f.context.clock.wallNowMs=3604999;}],
  ['clock changed',f=>{f.context.clock.wallNowMs+=1000;}],['known server deadline future',f=>{f.policy.server.retryAfterUntilMs=4000001;}],
  ['known block',f=>{Object.assign(f.policy.server,{explicitBlock:true});}],['known clock unverified',f=>{Object.assign(f.policy.server,{clock:'unknown'});}],['known instructions incomplete',f=>{Object.assign(f.policy.server,{knownInstructionsComplete:false});}],
  ['risk not accepted',f=>{Object.assign(f.policy,{unknownResponseRiskAccepted:false});}],['risk not user-approved',f=>{Object.assign(f.policy,{userApproved:false});}],['other clients active',f=>{Object.assign(f.policy.coordination,{otherClientsQuiescent:false});}],['different gate',f=>{Object.assign(f.policy.coordination,{sameRootGate:false});}],
];
test.each(negative)('new policy fails closed: %s',(_name,mutate)=>{const f=fixture();mutate(f);expect(()=>planRecovery(f.context,f.approval,f.policy)).toThrow();});
test('changed risk/server policy cannot use a previously issued snapshot pin',()=>{const f=fixture();f.policy.server.retryAfterUntilMs=8500;expect(()=>planRecovery(f.context,f.approval,f.policy)).toThrow('approval');});
test('even a newly pinned approval cannot override a future known deadline or skip the hour after its expiry',()=>{
  const f=fixture();f.policy.server.retryAfterUntilMs=4000001;f.approval.snapshotPin=conservativeRecoverySnapshotPin(f.context,f.policy);expect(()=>planRecovery(f.context,f.approval,f.policy)).toThrow('Clock');
});
test.each(['receipt-readback','run-partial'])('new run cannot be used after %s; reservations stay occupied',async kind=>{
  const f=fixture(),p=new FakeJournal(f.context,f.policy),append=p.appendExclusive.bind(p),read=p.readExclusive.bind(p);
  if(kind==='receipt-readback')p.readExclusive=async slot=>slot.startsWith('receipts/')?{partial:true}:read(slot);
  else p.appendExclusive=async(slot,v)=>{await append(slot,slot.startsWith('runs/')?{partial:true}:v);if(slot.startsWith('runs/'))throw Error('partial');};
  await expect(recordRecoveryProposal(f.approval,p,signal(),f.policy)).rejects.toThrow();const before=JSON.stringify([...p.records]);
  await expect(recordRecoveryProposal({...f.approval,id:id('7'),trialId:id('8')},p,signal(),f.policy)).rejects.toThrow();expect(JSON.stringify([...p.records])).toBe(before);
});
test('same-root reservation permits one successor; old evidence stays intact and partial records cannot be bypassed',async()=>{
  const f=fixture(),port=new FakeJournal(f.context,f.policy),old=JSON.stringify([...port.records]);
  const r=await Promise.allSettled([recordRecoveryProposal(f.approval,port,signal(),f.policy),recordRecoveryProposal({...f.approval,id:id('7'),trialId:id('8')},port,signal(),f.policy)]);
  expect(r.filter(x=>x.status==='fulfilled')).toHaveLength(1);expect(JSON.stringify([...port.records].filter(([k])=>k.startsWith('old/')))).toBe(old);
  const g=fixture(),partial=new FakeJournal(g.context,g.policy),append=partial.appendExclusive.bind(partial);
  partial.appendExclusive=async(slot,v)=>{await append(slot,slot.startsWith('approvals/')?{partial:true}:v);if(slot.startsWith('approvals/'))throw Error('fixture crash');};
  await expect(recordRecoveryProposal(g.approval,partial,signal(),g.policy)).rejects.toThrow();const before=JSON.stringify([...partial.records]);
  await expect(recordRecoveryProposal({...g.approval,id:id('7'),trialId:id('8')},partial,signal(),g.policy)).rejects.toThrow();expect(JSON.stringify([...partial.records])).toBe(before);
});
test.each(['server-block','clock-instance','history-pin'])('post-reservation recheck catches %s without appending receipt',async kind=>{
  const f=fixture(),p=new FakeJournal(f.context,f.policy),append=p.appendExclusive.bind(p);
  p.appendExclusive=async(slot,v)=>{await append(slot,v);if(kind==='server-block')Object.assign(f.policy.server,{explicitBlock:true});if(kind==='clock-instance')f.context.clock.instance=pin('9');if(kind==='history-pin')f.context.history[0]!.evidence.lease=pin('9');};
  await expect(recordRecoveryProposal(f.approval,p,signal(),structuredClone(f.policy))).rejects.toThrow();expect([...p.records.keys()].filter(k=>!k.startsWith('old/'))).toHaveLength(1);
});
test('fake successor receipt can be followed by only the two planned fake GETs, never a real execution grant',async()=>{
  const f=fixture(),p=new FakeJournal(f.context,f.policy);expect(await recordRecoveryProposal(f.approval,p,signal(),f.policy)).toMatchObject({executable:false,newRunPin:expect.stringMatching(/^[a-f0-9]{64}$/)});
  expect(p.records.get(`runs/${f.approval.trialId}.json`)).toMatchObject({state:'not-started',executable:false});
  const album=metadataFixture(),calls:string[]=[];const port=boundedGetTrial(async r=>{calls.push(r.kind);const b=Buffer.from(JSON.stringify(r.kind==='exact-discid'?album.lookup:album.release));return {status:200,url:r.url,headers:{'content-type':'application/json'},body:(async function*(){yield b;})()};});
  const result=await new MusicBrainzCandidates(port,new RateGate()).lookup(album.toc,AbortSignal.timeout(120000));expect(result.resolution.status).toBe('resolved');expect(calls).toEqual(['exact-discid','release-detail']);
});
test('known legacy schema uses derived sidecar IDs and the existing root-global journal gate without editing old records',async()=>{
  const parent=await temp(),root=path.join(parent,'fresh');await mkdir(root);const names=['controller','ended','approval','once','claim','lease','source','request','rate'] as const;
  const roles={} as Record<typeof names[number],string>;for(const n of names){roles[n]=n+'.json';await writeFile(path.join(root,roles[n]),JSON.stringify({role:n,wire:'unknown'}));}
  await writeFile(path.join(root,roles.controller),JSON.stringify({version:1,reviewedHead:'bcac8f3c631f8e470932363bf3a445b0a47d5000',scope:'musicbrainz-same-disc-once',sessionSHA256:pin('a'),maxGets:2}));
  await writeFile(path.join(root,roles.approval),JSON.stringify({version:1,scope:'musicbrainz-same-disc-once',sessionSHA256:pin('a'),reviewed:true,maxGets:2}));
  const beforeCheckpoint=await scanLegacy(root,roles,signal());await writeFile(path.join(root,'boot-checkpoint-v1.json'),JSON.stringify({fixtureOnly:true}));
  const manifest=await scanLegacy(root,roles,signal()),ids=legacyRecoveryIds(manifest),f=fixture();expect(ids).toEqual(legacyRecoveryIds(beforeCheckpoint));f.context.binding={rootPin:manifest.rootPin,sourcePin:manifest.sourcePin,requestPin:manifest.requestPin};
  Object.assign(f.context.history[0]!,{id:ids.parentTrialId,approvalId:ids.oldApprovalId,binding:f.context.binding});f.context.stops[0]!.trialId=ids.parentTrialId;
  const now=Date.now();Object.assign(f.context.clock,{wallStartMs:now-3600000,wallNowMs:now,monoStartMs:0,monoNowMs:3600000});f.context.stops[0]!.checkedAtMs=now-3600001;
  f.approval.parentTrialId=ids.parentTrialId;f.approval.issuedAtMs=now-100;f.approval.expiresAtMs=now+120000;f.approval.snapshotPin=conservativeRecoverySnapshotPin(f.context,f.policy);
  const proposal=planRecovery(f.context,f.approval,f.policy),guard=async(selected:string,s:AbortSignal)=>{s.throwIfAborted();if(selected!==root)throw Error('root');planRecovery(f.context,f.approval,f.policy);}; // Fake stop/ACL/clock attestations only.
  const consent:SuccessorConsent={approvalId:f.approval.id,trialId:f.approval.trialId,parentTrialId:ids.parentTrialId,manifestPin:manifestPin(manifest),reviewPin:f.approval.snapshotPin,userApproved:true,reviewed:true,maxGets:2,scope:'musicbrainz-exact-and-unique-release',issuedAtMs:f.approval.issuedAtMs,expiresAtMs:f.approval.expiresAtMs};
  const j=await NativeRecoveryJournal.open(root,manifest,guard,signal()),before=await readFile(path.join(root,roles.controller));expect(proposal.executable).toBe(false);
  const reviewed=legacyConsentPin(consent);await expect(j.prepareLegacy({...consent,trialId:id('9')},reviewed,signal())).rejects.toThrow('pin mismatch');
  const receipt=await j.prepareLegacy(consent,reviewed,signal()) as {receiptSnapshot:Parameters<typeof j.readReceipt>[2]};expect(await j.readReceipt(consent,signal(),receipt.receiptSnapshot)).toMatchObject({executable:false});
  await expect(j.prepareLegacy(consent,reviewed,signal())).rejects.toThrow();expect(await scanLegacy(root,roles,signal())).toEqual(manifest);expect(await readFile(path.join(root,roles.controller))).toEqual(before);expect((await readdir(path.join(root,'recovery-v1'))).sort()).toEqual(['anchor.json','approval.json','gate.json','receipt.json']);
});
