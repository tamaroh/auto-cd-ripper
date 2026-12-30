import {createHash} from 'node:crypto';

// Offline contract only: no filesystem/process/network adapter or CLI imports this module.
interface Binding {rootPin:string;sourcePin:string;requestPin:string}
interface Trial {
  id:string;parent:string|null;approvalId:string;processPin:string;
  binding:Binding;status:'failed'|'stopped';
  wire:{state:'unknown'|'confirmed';upperBound:number;confirmed:number|null};
  evidence:{approval:string;failure:string;once:string;claim:string;lease:string;journal:string};
  cooldown:{notBeforeMs:number;retryAfter:'bounded';clock:'continuous'};
}
interface StopProof {trialId:string;processPin:string;state:'confirmed-stopped';ownedIoClosed:true;pendingWrites:0;unknownOwners:false;checkedAtMs:number}
export interface RecoveryContext {
  binding:Binding;history:Trial[];stops:StopProof[];
  root:{private:true;fixedNtfs:true;unchanged:true};ledgerComplete:true;
  clock:{instance:string;wallStartMs:number;monoStartMs:number;wallNowMs:number;monoNowMs:number};
}
export interface RecoveryApproval {
  id:string;trialId:string;parentTrialId:string;snapshotPin:string;
  scope:'musicbrainz-exact-and-unique-release';decision:'approved-new-trial';
  userApproved:true;reviewed:true;maxGets:2;issuedAtMs:number;expiresAtMs:number;
}
type RecordValue=Record<string,unknown>;
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
function obj(v:unknown,keys:string[]):RecordValue {
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).sort().join()!==keys.sort().join())throw Error('Incomplete or unsupported recovery record');
  return v as RecordValue;
}
function pin(v:unknown):void {if(typeof v!=='string'||!/^[a-f0-9]{64}$/.test(v))throw Error('Invalid recovery pin');}
function id(v:unknown):void {if(typeof v!=='string'||!/^[a-f0-9]{32}$/.test(v))throw Error('Invalid recovery identity');}
function integer(v:unknown):void {if(!Number.isSafeInteger(v)||Number(v)<0)throw Error('Invalid recovery time/count');}
function binding(v:unknown):Binding {
  const r=obj(v,['rootPin','sourcePin','requestPin']);Object.values(r).forEach(pin);
  return {rootPin:r.rootPin as string,sourcePin:r.sourcePin as string,requestPin:r.requestPin as string};
}
/** Project to fixed key order before hashing. Proofs are trusted-port assertions, not OS evidence here. */
function snapshot(input:RecoveryContext) {
  obj(input,['binding','history','stops','root','ledgerComplete','clock']);
  const bound=binding(input.binding),root=obj(input.root,['private','fixedNtfs','unchanged']);
  if(input.ledgerComplete!==true||Object.values(root).some(v=>v!==true))throw Error('Root/history not proven');
  if(!Array.isArray(input.history)||!input.history.length||input.history.length>32||!Array.isArray(input.stops)||input.stops.length!==input.history.length)
    throw Error('Incomplete or oversized history');
  const ids=new Set<string>(),approvals=new Set<string>();
  const history=input.history.map((t,index)=>{
    obj(t,['id','parent','approvalId','processPin','binding','status','wire','evidence','cooldown']);
    id(t.id);id(t.approvalId);pin(t.processPin);
    if(ids.has(t.id)||approvals.has(t.approvalId)||t.parent!==(index?input.history[index-1]!.id:null)||!['failed','stopped'].includes(t.status))throw Error('Trial lineage invalid or not terminal');
    ids.add(t.id);approvals.add(t.approvalId);
    if(JSON.stringify(binding(t.binding))!==JSON.stringify(bound))throw Error('Different root/source/request');
    const wire=obj(t.wire,['state','upperBound','confirmed']);integer(wire.upperBound);
    if(Number(wire.upperBound)>2||wire.state==='unknown'&&wire.confirmed!==null||wire.state==='confirmed'&&(!Number.isInteger(wire.confirmed)||Number(wire.confirmed)<0||Number(wire.confirmed)>Number(wire.upperBound))||!['unknown','confirmed'].includes(String(wire.state)))throw Error('Invalid historical wire evidence');
    const e=obj(t.evidence,['approval','failure','once','claim','lease','journal']);Object.values(e).forEach(pin);
    const c=obj(t.cooldown,['notBeforeMs','retryAfter','clock']);integer(c.notBeforeMs);
    if(c.retryAfter!=='bounded'||c.clock!=='continuous')throw Error('Unknown cooldown/clock');
    return {id:t.id,parent:t.parent,approvalId:t.approvalId,processPin:t.processPin,binding:bound,status:t.status,
      wire:{state:wire.state,upperBound:wire.upperBound,confirmed:wire.confirmed},
      evidence:{approval:e.approval,failure:e.failure,once:e.once,claim:e.claim,lease:e.lease,journal:e.journal},
      cooldown:{notBeforeMs:c.notBeforeMs,retryAfter:c.retryAfter,clock:c.clock}};
  });
  const stops=input.stops.map((s,index)=>{
    obj(s,['trialId','processPin','state','ownedIoClosed','pendingWrites','unknownOwners','checkedAtMs']);integer(s.checkedAtMs);
    const trial=history[index]!;
    if(s.trialId!==trial.id||s.processPin!==trial.processPin||s.state!=='confirmed-stopped'||s.ownedIoClosed!==true||s.pendingWrites!==0||s.unknownOwners!==false)
      throw Error('Process identity/owned I/O stop not proven');
    return {trialId:s.trialId,processPin:s.processPin,state:s.state,ownedIoClosed:s.ownedIoClosed,pendingWrites:s.pendingWrites,unknownOwners:s.unknownOwners,checkedAtMs:s.checkedAtMs};
  });
  return {binding:bound,history,stops,root:{private:true,fixedNtfs:true,unchanged:true},ledgerComplete:true};
}
export const recoverySnapshotPin=(input:RecoveryContext):string=>hash(snapshot(input));

export function planRecovery(input:RecoveryContext,approval:RecoveryApproval) {
  const s=snapshot(input),snapshotPin=hash(s),last=s.history.at(-1)!;
  obj(approval,['id','trialId','parentTrialId','snapshotPin','scope','decision','userApproved','reviewed','maxGets','issuedAtMs','expiresAtMs']);
  id(approval.id);id(approval.trialId);pin(approval.snapshotPin);integer(approval.issuedAtMs);integer(approval.expiresAtMs);
  if(approval.parentTrialId!==last.id||approval.snapshotPin!==snapshotPin||approval.scope!=='musicbrainz-exact-and-unique-release'||approval.decision!=='approved-new-trial'||
    approval.userApproved!==true||approval.reviewed!==true||approval.maxGets!==2||s.history.some(t=>t.id===approval.trialId||t.approvalId===approval.id))throw Error('New individual approval not bound to this history');
  const c=obj(input.clock,['instance','wallStartMs','monoStartMs','wallNowMs','monoNowMs']);pin(c.instance);
  [c.wallStartMs,c.monoStartMs,c.wallNowMs,c.monoNowMs].forEach(integer);
  const elapsed=Number(c.monoNowMs)-Number(c.monoStartMs),wall=Number(c.wallNowMs)-Number(c.wallStartMs);
  const boundary=Math.max(...s.history.map(t=>Number(t.cooldown.notBeforeMs)),...s.stops.map(p=>p.checkedAtMs));
  if(elapsed<1100||wall<0||Math.abs(wall-elapsed)>250||Number(c.wallStartMs)<boundary||approval.issuedAtMs<Math.max(...s.stops.map(p=>p.checkedAtMs))||approval.issuedAtMs>Number(c.wallStartMs)||approval.expiresAtMs<=Number(c.wallNowMs)||approval.expiresAtMs<=approval.issuedAtMs)
    throw Error('Clock/cooldown/approval lifetime not satisfied');
  // No executable grant: future native recovery/runner integration needs a separate review.
  return {version:1,kind:'offline-recovery-proposal',executable:false,binding:s.binding,snapshotPin,
    parentTrialId:last.id,trialId:approval.trialId,approval:{...approval},clockInstance:c.instance,
    historicalWireUpperBound:s.history.reduce((sum,t)=>sum+Number(t.wire.upperBound),0),
    historicalWireUnknown:s.history.some(t=>t.wire.state==='unknown')};
}

export interface RecoveryJournalPort {
  inspect(signal:AbortSignal):Promise<RecoveryContext>;
  /** Fixed slot, exclusive create + bounded durable write. Partial/unknown writes stay occupied. Never replace/delete. */
  appendExclusive(slot:string,value:unknown,signal:AbortSignal):Promise<void>;
}
/** Fake journal contract only. Missing/partial receipts cannot authorize a new request. */
export async function recordRecoveryProposal(approval:RecoveryApproval,port:RecoveryJournalPort,signal:AbortSignal):Promise<unknown> {
  const step=async<T>(fn:()=>Promise<T>):Promise<T>=>{
    signal.throwIfAborted();let stop=()=>{};
    const stopped=new Promise<never>((_,reject)=>{stop=()=>reject(Error('Recovery cancelled/deadline'));signal.addEventListener('abort',stop,{once:true});});
    try{const result=await Promise.race([fn(),stopped]);signal.throwIfAborted();return result;}
    finally{signal.removeEventListener('abort',stop);}
  };
  const consent=structuredClone(approval),initial=structuredClone(await step(()=>port.inspect(signal)));
  const plan=planRecovery(initial,consent);let clock={...initial.clock};
  const recheck=async()=>{
    const current=structuredClone(await step(()=>port.inspect(signal)));
    const now=planRecovery(current,consent);
    if(hash(now)!==hash(plan)||current.clock.instance!==clock.instance||current.clock.wallStartMs!==clock.wallStartMs||current.clock.monoStartMs!==clock.monoStartMs||
      current.clock.wallNowMs<clock.wallNowMs||current.clock.monoNowMs<clock.monoNowMs)throw Error('Recovery context changed');
    clock={...current.clock};
  };
  const approvalRecord={version:1,kind:'offline-individual-approval',executable:false,plan};
  const successor={version:1,kind:'offline-successor',executable:false,parentTrialId:plan.parentTrialId,trialId:plan.trialId,approvalPin:hash(approvalRecord),snapshotPin:plan.snapshotPin};
  // Reserve the parent's sole successor FIRST: a partial approval must not allow a different approval to bypass a crash.
  await recheck();await step(()=>port.appendExclusive(`successors/${plan.parentTrialId}.json`,successor,signal));await recheck();
  await step(()=>port.appendExclusive(`approvals/${consent.id}.json`,structuredClone(approvalRecord),signal));await recheck();
  const receipt={version:1,kind:'offline-recovery-receipt',executable:false,planPin:hash(plan),approvalPin:hash(approvalRecord),successorPin:hash(successor)};
  await step(()=>port.appendExclusive(`receipts/${plan.trialId}.json`,receipt,signal));await recheck();
  return receipt;
}
