import {expect,test} from 'vitest';
import {planRecovery,recoverySnapshotPin,recordRecoveryProposal,type RecoveryContext,type RecoveryApproval,type RecoveryJournalPort} from '../src/metadata/recovery.js';

const pin=(c:string)=>c.repeat(64),id=(c:string)=>c.repeat(32);
function fixture(){
  const context:RecoveryContext={
    binding:{rootPin:pin('a'),sourcePin:pin('b'),requestPin:pin('c')},
    root:{private:true,fixedNtfs:true,unchanged:true},ledgerComplete:true,
    history:[{id:id('1'),parent:null,approvalId:id('4'),processPin:pin('d'),
      binding:{rootPin:pin('a'),sourcePin:pin('b'),requestPin:pin('c')},status:'failed',
      wire:{state:'unknown',upperBound:1,confirmed:null},
      evidence:{approval:pin('1'),failure:pin('2'),once:pin('3'),claim:pin('4'),lease:pin('5'),journal:pin('6')},
      cooldown:{notBeforeMs:8000,retryAfter:'bounded',clock:'continuous'}}],
    stops:[{trialId:id('1'),processPin:pin('d'),state:'confirmed-stopped',ownedIoClosed:true,pendingWrites:0,unknownOwners:false,checkedAtMs:5000}],
    clock:{instance:pin('e'),wallStartMs:9000,monoStartMs:100,wallNowMs:10100,monoNowMs:1200},
  };
  const approval:RecoveryApproval={id:id('2'),trialId:id('3'),parentTrialId:id('1'),snapshotPin:recoverySnapshotPin(context),
    scope:'musicbrainz-exact-and-unique-release',decision:'approved-new-trial',userApproved:true,reviewed:true,maxGets:2,issuedAtMs:6000,expiresAtMs:20000};
  return {context,approval};
}
class FakeJournal implements RecoveryJournalPort {
  readonly records=new Map<string,unknown>(['failure','once','claim','lease','evidence'].map(n=>['old/'+n,{retained:n}]));
  readonly events:string[]=[];
  constructor(readonly context:RecoveryContext){}
  async inspect():Promise<RecoveryContext>{return structuredClone(this.context);}
  async appendExclusive(slot:string,value:unknown):Promise<void>{
    if(this.records.has(slot))throw Error('Exclusive slot occupied');
    this.records.set(slot,structuredClone(value));this.events.push(slot);
  }
}
test('explicit new approval creates an offline proposal without erasing unknown historical wire count',()=>{
  const {context,approval}=fixture(),before=JSON.stringify(context);
  expect(planRecovery(context,approval)).toMatchObject({executable:false,parentTrialId:id('1'),trialId:id('3'),historicalWireUpperBound:1,historicalWireUnknown:true});
  expect(JSON.stringify(context)).toBe(before);
});

const invalid:[string,(c:RecoveryContext,a:RecoveryApproval)=>void][]=[
  ['no user consent',(_c,a)=>Object.assign(a,{userApproved:false})],
  ['no review',(_c,a)=>Object.assign(a,{reviewed:false})],
  ['expired',(_c,a)=>{a.expiresAtMs=10100;}],
  ['consent before stop proof',(_c,a)=>{a.issuedAtMs=4000;}],
  ['wrong approval scope',(_c,a)=>{Object.assign(a,{scope:'automatic-retry'});} ],
  ['budget expansion',(_c,a)=>{Object.assign(a,{maxGets:3});}],
  ['old trial reused',(c,a)=>{a.trialId=c.history[0]!.id;}],
  ['old approval reused',(c,a)=>{a.id=c.history[0]!.approvalId;}],
  ['wrong parent',(_c,a)=>{a.parentTrialId=id('9');}],
  ['missing history',c=>{c.history=[];}],
  ['incomplete ledger',c=>{Object.assign(c,{ledgerComplete:false});}],
  ['missing legacy failure pin',c=>{Object.assign(c.history[0]!.evidence,{failure:undefined});}],
  ['changed legacy lease',c=>{c.history[0]!.evidence.lease=pin('9');}],
  ['changed source',c=>{c.binding.sourcePin=pin('9');}],
  ['different root',c=>{c.binding.rootPin=pin('9');}],
  ['different request',c=>{c.binding.requestPin=pin('9');}],
  ['broad root ACL',c=>{Object.assign(c.root,{private:false});}],
  ['unverified filesystem',c=>{Object.assign(c.root,{fixedNtfs:false});}],
  ['PID reuse/instance mismatch',c=>{c.stops[0]!.processPin=pin('9');}],
  ['unknown stop',c=>{Object.assign(c.stops[0]!,{state:'unknown'});}],
  ['unknown owned I/O',c=>{Object.assign(c.stops[0]!,{ownedIoClosed:false});}],
  ['pending local write',c=>{Object.assign(c.stops[0]!,{pendingWrites:1});}],
  ['unknown descendant/owner',c=>{Object.assign(c.stops[0]!,{unknownOwners:true});}],
  ['missing stop proof',c=>{c.stops=[];}],
  ['unfinished trial',c=>{Object.assign(c.history[0]!,{status:'running'});}],
  ['invalid unknown wire count',c=>{c.history[0]!.wire.confirmed=0;}],
  ['negative time',c=>{c.clock.monoStartMs=-1;}],
  ['insufficient monotonic wait',c=>{c.clock.monoNowMs=1199;c.clock.wallNowMs=10099;}],
  ['wall jump',c=>{c.clock.wallNowMs+=1000;}],
  ['clock reversal',c=>{c.clock.wallNowMs=8999;}],
];
test.each(invalid)('recovery fails closed: %s',(_name,mutate)=>{
  const {context,approval}=fixture();mutate(context,approval);expect(()=>planRecovery(context,approval)).toThrow();
});
test.each(['Retry-After future','Retry-After unknown','historical clock unknown'])('even newly pinned approval cannot override %s',kind=>{
  const {context,approval}=fixture();
  if(kind==='Retry-After future')context.history[0]!.cooldown.notBeforeMs=30000;
  else Object.assign(context.history[0]!.cooldown,kind==='Retry-After unknown'?{retryAfter:'unknown'}:{clock:'unknown'});
  if(kind==='Retry-After future')approval.snapshotPin=recoverySnapshotPin(context);
  expect(()=>planRecovery(context,approval)).toThrow();
});
test('complete multi-trial history retains earlier unknown wire upper bounds and all stop proofs',()=>{
  const {context,approval}=fixture(),second=structuredClone(context.history[0]!);
  second.parent=second.id;second.id=id('5');second.approvalId=id('6');second.processPin=pin('f');second.wire={state:'confirmed',upperBound:2,confirmed:2};
  context.history.push(second);context.stops.push({...context.stops[0]!,trialId:second.id,processPin:second.processPin});
  approval.parentTrialId=second.id;approval.snapshotPin=recoverySnapshotPin(context);
  expect(planRecovery(context,approval)).toMatchObject({historicalWireUpperBound:3,historicalWireUnknown:true});
  context.history.reverse();expect(()=>planRecovery(context,approval)).toThrow();
});
test('fixed slots reserve one successor before approval and receipt; old markers stay byte-equivalent',async()=>{
  const {context,approval}=fixture(),port=new FakeJournal(context),before=JSON.stringify([...port.records]);
  const result=await recordRecoveryProposal(approval,port,new AbortController().signal);
  expect(result).toMatchObject({kind:'offline-recovery-receipt',executable:false});
  expect(port.events).toEqual([`successors/${approval.parentTrialId}.json`,`approvals/${approval.id}.json`,`receipts/${approval.trialId}.json`]);
  expect(JSON.stringify([...port.records].filter(([k])=>k.startsWith('old/')))).toBe(before);
  await expect(recordRecoveryProposal(approval,port,new AbortController().signal)).rejects.toThrow('occupied');
});
test('competing distinct approvals for the same parent can record at most one successor/receipt',async()=>{
  const {context,approval}=fixture(),port=new FakeJournal(context),other={...approval,id:id('7'),trialId:id('8')};
  const results=await Promise.allSettled([recordRecoveryProposal(approval,port,new AbortController().signal),recordRecoveryProposal(other,port,new AbortController().signal)]);
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  expect([...port.records.keys()].filter(k=>k.startsWith('successors/'))).toHaveLength(1);
  expect([...port.records.keys()].filter(k=>k.startsWith('receipts/'))).toHaveLength(1);
  expect([...port.records.keys()].filter(k=>k.startsWith('approvals/'))).toHaveLength(1);
});
test.each(['approvals/','successors/','receipts/'])('crash/partial append at %s keeps occupied evidence and cannot replay',async failure=>{
  const {context,approval}=fixture(),port=new FakeJournal(context),append=port.appendExclusive.bind(port);
  port.appendExclusive=async(slot,value)=>{
    if(slot.startsWith(failure)){await append(slot,{partial:true});throw Error('fake crash');}
    await append(slot,value);
  };
  await expect(recordRecoveryProposal(approval,port,new AbortController().signal)).rejects.toThrow();
  const before=JSON.stringify([...port.records]);
  await expect(recordRecoveryProposal(approval,port,new AbortController().signal)).rejects.toThrow();
  const other={...approval,id:id('7'),trialId:id('8')};
  await expect(recordRecoveryProposal(other,port,new AbortController().signal)).rejects.toThrow();
  expect(JSON.stringify([...port.records])).toBe(before);
});
test('context changed after successor reservation prevents approval and receipt',async()=>{
  const {context,approval}=fixture(),port=new FakeJournal(context),append=port.appendExclusive.bind(port);
  port.appendExclusive=async(slot,value)=>{await append(slot,value);context.history[0]!.evidence.once=pin('9');};
  await expect(recordRecoveryProposal(approval,port,new AbortController().signal)).rejects.toThrow();expect(port.events).toHaveLength(1);
});
test.each(['clock identity','clock rollback','approval expiry'])('recheck catches %s after an append',async kind=>{
  const {context,approval}=fixture(),port=new FakeJournal(context),append=port.appendExclusive.bind(port);
  port.appendExclusive=async(slot,value)=>{
    await append(slot,value);
    if(kind==='clock identity')context.clock.instance=pin('9');
    else if(kind==='clock rollback'){context.clock.wallNowMs--;context.clock.monoNowMs--;}
    else {context.clock.wallNowMs=20000;context.clock.monoNowMs=11100;}
  };
  await expect(recordRecoveryProposal(approval,port,new AbortController().signal)).rejects.toThrow();expect(port.events).toHaveLength(1);
});
test('abort before inspection starts no journal operation',async()=>{
  const {context,approval}=fixture(),port=new FakeJournal(context),c=new AbortController();c.abort();
  await expect(recordRecoveryProposal(approval,port,c.signal)).rejects.toThrow();expect(port.events).toHaveLength(0);
});
test('deadline during uncooperative reservation returns failure; late append never causes approval/receipt',async()=>{
  const {context,approval}=fixture(),port=new FakeJournal(context),c=new AbortController();
  let release=()=>{},started=()=>{};const active=new Promise<void>(r=>started=r),append=port.appendExclusive.bind(port);
  port.appendExclusive=async(slot,value)=>{started();await new Promise<void>(r=>release=r);await append(slot,value);};
  const pending=recordRecoveryProposal(approval,port,c.signal);await active;c.abort('deadline');await expect(pending).rejects.toThrow('cancelled');
  release();await new Promise(r=>setTimeout(r,0));expect(port.events).toHaveLength(1);
  expect([...port.records.keys()].some(k=>k.startsWith('approvals/'))).toBe(false);
});

test('finite cooldown can expire under a stable clock with fresh individual consent; old state is retained',()=>{
  const {context,approval}=fixture();context.history[0]!.cooldown.notBeforeMs=30000;approval.snapshotPin=recoverySnapshotPin(context);
  expect(()=>planRecovery(context,approval)).toThrow();
  context.clock.wallStartMs=30000;context.clock.wallNowMs=31100;
  const fresh={...approval,id:id('7'),issuedAtMs:30000,expiresAtMs:40000};
  expect(planRecovery(context,fresh)).toMatchObject({executable:false,historicalWireUnknown:true,historicalWireUpperBound:1});
  expect(context.history[0]!.evidence.lease).toBe(pin('5'));
});
