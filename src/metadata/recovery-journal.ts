import {lstat,mkdir,open,readdir,readFile} from 'node:fs/promises';
import path from 'node:path';
import {plain,digest} from './private-store.js';
import {strictJson} from './http.js';
import type {FileSnapshot} from './input.js';
import {hashFile} from '../verification.js';
import {windowsComponentIssues,componentCollisions} from './windows.js';

type Roles='controller'|'ended'|'approval'|'once'|'claim'|'lease'|'source'|'request'|'rate';
export interface LegacyManifest {rootPin:string;directories:{path:string;identity:string}[];files:FileSnapshot[];roles:Record<Roles,string>;sourcePin:string;requestPin:string}
export interface SuccessorConsent {approvalId:string;trialId:string;parentTrialId:string;manifestPin:string;reviewPin:string;userApproved:true;reviewed:true;maxGets:2;scope:'musicbrainz-exact-and-unique-release';issuedAtMs:number;expiresAtMs:number}
export type JournalGuard=(root:string,signal:AbortSignal)=>Promise<void>;
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const roles:Roles[]=['controller','ended','approval','once','claim','lease','source','request','rate'];
const journalName='recovery-v1';
const id=(s:unknown)=>{if(typeof s!=='string'||!/^[a-f0-9]{32}$/.test(s))throw Error('Invalid successor ID');};
const pin=(s:unknown)=>{if(typeof s!=='string'||!/^[a-f0-9]{64}$/.test(s))throw Error('Invalid successor pin');};
function relative(s:string):void {if(typeof s!=='string'||!s||s.includes('\\')||s.split('/').some(p=>windowsComponentIssues(p).length)||path.isAbsolute(s)||s.split('/')[0]===journalName)throw Error('Unsafe legacy record path');}
async function rootPin(root:string):Promise<string>{const s=await lstat(await plain(root),{bigint:true});if(!s.isDirectory())throw Error('Root required');return digest(JSON.stringify([root.toLowerCase(),String(s.dev),String(s.ino)]));}
async function snapshot(file:string,signal:AbortSignal):Promise<FileSnapshot>{
  signal.throwIfAborted();await plain(file);const a=await lstat(file,{bigint:true});
  if(!a.isFile()||a.size>262144n)throw Error('Record limit');const sha256=await hashFile(file,signal),b=await lstat(file,{bigint:true});
  if(a.dev!==b.dev||a.ino!==b.ino||a.size!==b.size||a.mtimeNs!==b.mtimeNs||a.ctimeNs!==b.ctimeNs)throw Error('Record changed');
  signal.throwIfAborted();return {file,sha256,bytes:Number(b.size),device:String(b.dev),inode:String(b.ino),modified:String(b.mtimeNs),changed:String(b.ctimeNs)};
}
/** Read-only complete record inventory; caller's reviewed manifest is the authority, never this current scan alone. */
export async function scanLegacy(root:string,rolePaths:Record<Roles,string>,signal:AbortSignal,excludeCheckpoint=false,excludeObservationCheckpoint=false,excludeObservationReceipt=false):Promise<LegacyManifest> {
  if(!same(Object.keys(rolePaths).sort(),[...roles].sort())||componentCollisions(Object.values(rolePaths)))throw Error('Complete unique role map required');
  Object.values(rolePaths).forEach(relative);const canonical=await plain(root),identity=await rootPin(canonical),files:FileSnapshot[]=[],directories:{path:string;identity:string}[]=[];
  async function walk(dir:string,depth:number):Promise<void>{
    signal.throwIfAborted();await plain(dir);if(depth>6)throw Error('Inventory depth');
    for(const n of (await readdir(dir)).sort()){
      if(dir===canonical&&n===journalName)continue;
      if(dir===canonical&&excludeCheckpoint&&n==='boot-checkpoint-v1.json')continue;
      if(dir===canonical&&excludeObservationCheckpoint&&n==='observation-checkpoint-v1.json')continue;
      if(dir===canonical&&excludeObservationReceipt&&n==='observation-checkpoint-receipt-v1.json')continue;
      const file=path.join(dir,n),s=await lstat(await plain(file));
      if(s.isDirectory()){
        const d=await lstat(file,{bigint:true});directories.push({path:path.relative(canonical,file).split(path.sep).join('/'),identity:digest(JSON.stringify([String(d.dev),String(d.ino),String(d.mtimeNs),String(d.ctimeNs)]))});
        await walk(file,depth+1);
      }
      else {if(!s.isFile()||s.size>262144||files.length>=128)throw Error('Unsupported legacy record');
        const p=path.relative(canonical,file).split(path.sep).join('/');relative(p);
        const before=await snapshot(file,signal);if(p.endsWith('.json')||Object.values(rolePaths).includes(p))strictJson(await readFile(file,{signal}));
        if(!same(before,await snapshot(file,signal)))throw Error('Legacy record changed');files.push({...before,file:p});}
    }
  }
  await walk(canonical,0);files.sort((a,b)=>a.file.localeCompare(b.file,'en'));
  if(componentCollisions([...files.map(f=>f.file),...directories.map(d=>d.path)]))throw Error('Inventory case/Unicode collision');
  const get=(role:Roles)=>{const f=files.find(f=>f.file===rolePaths[role]);if(!f)throw Error('Missing required legacy record');return f.sha256;};
  roles.forEach(get);if(identity!==await rootPin(canonical))throw Error('Root replaced');
  return {rootPin:identity,directories,files,roles:{...rolePaths},sourcePin:get('source'),requestPin:get('request')};
}
export const manifestPin=(m:LegacyManifest):string=>digest(JSON.stringify(m));
/** Migration sidecar IDs derived from reviewed bytes, NEVER claimed to have existed in legacy records. */
export function legacyRecoveryIds(m:LegacyManifest):{parentTrialId:string;oldApprovalId:string}{
  pin(m.rootPin);
  const rolePin=(role:'controller'|'approval')=>{const f=m.files.find(f=>f.file===m.roles[role]);if(!f)throw Error('Legacy identity missing');pin(f.sha256);return f.sha256;};
  return {parentTrialId:digest(JSON.stringify(['bcac8f3-parent',m.rootPin,rolePin('controller')])).slice(0,32),
    oldApprovalId:digest(JSON.stringify(['bcac8f3-approval',m.rootPin,rolePin('approval')])).slice(0,32)};
}
export const legacyConsentPin=(a:SuccessorConsent):string=>digest(JSON.stringify(a));
async function finiteJson(file:string,signal:AbortSignal):Promise<unknown>{
  await plain(file);const s=await lstat(file);if(!s.isFile()||s.size<=0||s.size>262144)throw Error('Incomplete journal record');
  const a=await snapshot(file,signal),value=strictJson(await readFile(file,{signal}));if(!same(a,await snapshot(file,signal)))throw Error('Journal record changed');return value;
}

/** One prepared successor per root. No delete/release/reset API; output is NEVER an execution grant. */
export class NativeRecoveryJournal {
  private sealed:FileSnapshot|undefined;
  private readonly wallStart=Date.now();
  private readonly monoStart=performance.now();
  private constructor(private readonly root:string,private readonly expected:LegacyManifest,private readonly guard:JournalGuard,
    private readonly directoryIdentity:string){}
  static async open(root:string,manifest:LegacyManifest,guard:JournalGuard,signal:AbortSignal):Promise<NativeRecoveryJournal>{
    manifest=structuredClone(manifest);
    // guard must attest fixed-root privacy, boot/checkpoint, cooldown and review scope; tests inject fake attestations.
    await guard(root,signal);signal.throwIfAborted();await plain(root);
    if(!same(manifest,await scanLegacy(root,manifest.roles,signal)))throw Error('Legacy inventory/pin mismatch');
    const dir=path.join(root,journalName);let created=false;
    try{await mkdir(dir,{mode:0o700});created=true;}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;}
    const identity=await rootPin(dir),journal=new NativeRecoveryJournal(root,structuredClone(manifest),guard,identity);
    const anchor={version:1,kind:'recovery-anchor',rootPin:manifest.rootPin,manifestPin:manifestPin(manifest),directoryIdentity:identity};
    if(created){await journal.append('anchor.json',anchor,signal);} // Partial create is never adopted.
    else if(!same(await finiteJson(path.join(dir,'anchor.json'),signal),anchor))throw Error('Journal anchor changed');
    await journal.check(signal);return journal;
  }
  private async check(signal:AbortSignal):Promise<void>{
    signal.throwIfAborted();await this.guard(this.root,signal);signal.throwIfAborted();
    if(Math.abs(Date.now()-this.wallStart-(performance.now()-this.monoStart))>250)throw Error('Journal clock changed');
    if(this.directoryIdentity!==await rootPin(path.join(this.root,journalName))||!same(this.expected,await scanLegacy(this.root,this.expected.roles,signal)))throw Error('ABA/inventory/root binding changed');
    const names=await readdir(path.join(this.root,journalName));if(names.some(n=>!['anchor.json','gate.json','approval.json','receipt.json'].includes(n)))throw Error('Unknown/partial journal entry');
    const anchor=await finiteJson(path.join(this.root,journalName,'anchor.json'),signal);
    if(!same(anchor,{version:1,kind:'recovery-anchor',rootPin:this.expected.rootPin,manifestPin:manifestPin(this.expected),directoryIdentity:this.directoryIdentity}))throw Error('Anchor changed');
  }
  private async append(name:string,value:unknown,signal:AbortSignal):Promise<void>{
    signal.throwIfAborted();await plain(path.join(this.root,journalName));
    const h=await open(path.join(this.root,journalName,name),'wx',0o600);
    try{await h.writeFile(JSON.stringify(value)+'\n');await h.sync();}finally{await h.close();}
    signal.throwIfAborted();if(!same(value,await finiteJson(path.join(this.root,journalName,name),signal)))throw Error('Journal readback mismatch');
  }
  async prepare(consent:SuccessorConsent,signal:AbortSignal):Promise<unknown>{
    return this.prepareBound(consent,signal,false);
  }
  /** Known failed bcac8f3 schema only; importLegacy/stop/policy proof is still mandatory in the reviewed guard. */
  async prepareLegacy(consent:SuccessorConsent,reviewedConsentPin:string,signal:AbortSignal):Promise<unknown>{
    pin(reviewedConsentPin);if(legacyConsentPin(consent)!==reviewedConsentPin)throw Error('Reviewed full legacy consent pin mismatch');
    return this.prepareBound(consent,signal,true);
  }
  private async prepareBound(consent:SuccessorConsent,signal:AbortSignal,legacyMode:boolean):Promise<unknown>{
    const a=structuredClone(consent);id(a.approvalId);id(a.trialId);id(a.parentTrialId);pin(a.manifestPin);pin(a.reviewPin);
    if(Object.keys(a).sort().join()!==['approvalId','trialId','parentTrialId','manifestPin','reviewPin','userApproved','reviewed','maxGets','scope','issuedAtMs','expiresAtMs'].sort().join()||
      a.userApproved!==true||a.reviewed!==true||a.maxGets!==2||a.trialId===a.parentTrialId||a.manifestPin!==manifestPin(this.expected))throw Error('New individual consent not bound');
    this.consentTime(a);
    await this.check(signal);
    const legacy=await finiteJson(path.join(this.root,this.expected.roles.controller),signal) as Record<string,unknown>;
    const oldApproval=await finiteJson(path.join(this.root,this.expected.roles.approval),signal) as Record<string,unknown>;
    if(legacyMode){
      if(Object.keys(legacy).sort().join()!==['version','reviewedHead','scope','sessionSHA256','maxGets'].sort().join()||
        Object.keys(oldApproval).sort().join()!==['version','scope','sessionSHA256','reviewed','maxGets'].sort().join()||legacy.version!==1||oldApproval.version!==1||
        legacy.reviewedHead!=='bcac8f3c631f8e470932363bf3a445b0a47d5000'||legacy.scope!=='musicbrainz-same-disc-once'||oldApproval.scope!==legacy.scope||
        oldApproval.reviewed!==true||legacy.maxGets!==2||oldApproval.maxGets!==2||oldApproval.sessionSHA256!==legacy.sessionSHA256)throw Error('Unsupported legacy lineage schema');
      pin(legacy.sessionSHA256);const ids=legacyRecoveryIds(this.expected);
      if(a.parentTrialId!==ids.parentTrialId||a.approvalId===ids.oldApprovalId)throw Error('Legacy migration lineage/approval mismatch');
    }else if(legacy.trialId!==a.parentTrialId||a.approvalId===oldApproval.approvalId)throw Error('Legacy lineage/approval mismatch');
    const gate={version:1,kind:'prepared-successor-gate',executable:false,consent:a};
    await this.append('gate.json',gate,signal);await this.check(signal);this.consentTime(a); // Root-global fixed exclusive slot, before approval.
    await this.append('approval.json',{version:1,kind:'new-individual-consent',executable:false,consent:a},signal);await this.check(signal);this.consentTime(a);
    const dir=path.join(this.root,journalName),gateSnapshot=await snapshot(path.join(dir,'gate.json'),signal),approvalSnapshot=await snapshot(path.join(dir,'approval.json'),signal);
    const receipt={version:1,kind:'prepared-only-receipt',executable:false,gatePin:digest(JSON.stringify(gate)),manifestPin:a.manifestPin,trialId:a.trialId,gateSnapshot,approvalSnapshot};
    await this.append('receipt.json',receipt,signal);await this.check(signal);
    this.sealed=await snapshot(path.join(dir,'receipt.json'),signal);
    return {executable:false,receipt:await this.readReceipt(a,signal),receiptSnapshot:this.sealed};
  }
  async readReceipt(expected:SuccessorConsent,signal:AbortSignal,reviewedSnapshot?:FileSnapshot):Promise<unknown>{
    await this.check(signal);this.consentTime(expected);const dir=path.join(this.root,journalName);
    const receiptSnapshot=reviewedSnapshot??this.sealed;
    if(!receiptSnapshot||receiptSnapshot.file!==path.join(dir,'receipt.json')||!same(receiptSnapshot,await snapshot(receiptSnapshot.file,signal)))throw Error('Reviewed receipt identity/pin required');
    if(!same((await readdir(dir)).sort(),['anchor.json','approval.json','gate.json','receipt.json']))throw Error('Incomplete journal');
    const gate=await finiteJson(path.join(dir,'gate.json'),signal),approval=await finiteJson(path.join(dir,'approval.json'),signal),receipt=await finiteJson(path.join(dir,'receipt.json'),signal);
    if(!same(gate,{version:1,kind:'prepared-successor-gate',executable:false,consent:expected})||
      !same(approval,{version:1,kind:'new-individual-consent',executable:false,consent:expected})||
      !same(receipt,{version:1,kind:'prepared-only-receipt',executable:false,gatePin:digest(JSON.stringify(gate)),manifestPin:manifestPin(this.expected),trialId:expected.trialId,
        gateSnapshot:await snapshot(path.join(dir,'gate.json'),signal),approvalSnapshot:await snapshot(path.join(dir,'approval.json'),signal)}))throw Error('Receipt/evidence binding mismatch');
    await this.check(signal);this.consentTime(expected);return receipt;
  }
  private consentTime(a:SuccessorConsent):void {
    if(a.scope!=='musicbrainz-exact-and-unique-release'||!Number.isSafeInteger(a.issuedAtMs)||!Number.isSafeInteger(a.expiresAtMs)||a.issuedAtMs<0||
      a.issuedAtMs>Date.now()||a.expiresAtMs<=Date.now()||a.expiresAtMs<=a.issuedAtMs)throw Error('New consent scope/lifetime invalid');
  }
}
