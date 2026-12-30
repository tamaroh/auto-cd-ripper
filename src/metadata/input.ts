import {lstat,readFile,readdir} from 'node:fs/promises';
import path from 'node:path';
import {hashFile} from '../verification.js';
import {discIdentity,type DiscIdentity} from './discid.js';
import type {Toc} from '../model.js';
import {digest,plain} from './private-store.js';

type ObjectValue = Record<string,unknown>;
export const sourceNames = ['request.json','inventory.json','tools.json','result.json'];
export const validationNames = ['offline-request.json','offline-before.json','offline-after.json','result.json'];
export const object = (v: unknown): ObjectValue => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Invalid evidence object');
  return v as ObjectValue;
};
const array = (v: unknown): unknown[] => {if(!Array.isArray(v)||v.length>400)throw new Error('Invalid evidence list');return v;};
export const isHash = (v: unknown): v is string => typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
const same = (a: unknown,b: unknown): boolean => JSON.stringify(a)===JSON.stringify(b);
export interface FileSnapshot {file:string;sha256:string;bytes:number;device:string;inode:string;modified:string;changed:string}
export async function snapshot(file: string,signal: AbortSignal): Promise<FileSnapshot> {
  signal.throwIfAborted();await plain(file);
  const a = await lstat(file,{bigint:true});
  if (!a.isFile() || a.size<=0 || a.size>1_000_000_000n) throw new Error('Invalid source size/type');
  const sha256 = await hashFile(file,signal), b = await lstat(file,{bigint:true});await plain(file);
  if(a.dev!==b.dev||a.ino!==b.ino||a.size!==b.size||a.mtimeNs!==b.mtimeNs||a.ctimeNs!==b.ctimeNs)throw new Error('Source changed during read');
  return {file,sha256,bytes:Number(b.size),device:String(b.dev),inode:String(b.ino),modified:String(b.mtimeNs),changed:String(b.ctimeNs)};
}
async function json(file: string,pin: unknown,signal: AbortSignal): Promise<{value:unknown;snapshot:FileSnapshot}> {
  if (!isHash(pin)) throw new Error('Explicit manifest hash required');
  await plain(file);if((await lstat(file)).size>256*1024)throw new Error('Manifest size limit');
  const before = await snapshot(file,signal);
  if(before.bytes>256*1024||before.sha256!==pin)throw new Error('Manifest hash/size mismatch');
  const bytes = await readFile(file,{signal});
  if(digest(bytes)!==pin||!same(before,await snapshot(file,signal)))throw new Error('Manifest changed');
  return {value:JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,'')),snapshot:before};
}
export interface MetadataInput {identity:DiscIdentity;source:string;validation:string;files:FileSnapshot[];claim:string}
/** Inherit local independent validation only when current sources match its exact snapshots. No decode or process. */
export async function bindInput(requestFile:string,pin:string,signal:AbortSignal):Promise<MetadataInput> {
  const request = await json(await plain(requestFile),pin,signal), r=object(request.value);
  if(r.version!==1||typeof r.sourceJob!=='string'||typeof r.validationJob!=='string')throw new Error('Unsupported metadata request');
  const identity=discIdentity(r.toc as Toc),source=await plain(r.sourceJob),validation=await plain(r.validationJob);
  if(source===validation)throw new Error('Source/validation jobs must differ');
  const manifestPins=object(r.sourceManifests),validationPins=object(r.validationManifests);
  if(!same(Object.keys(manifestPins).sort(),[...sourceNames].sort())||!same(Object.keys(validationPins).sort(),[...validationNames].sort()))
    throw new Error('Exact manifest pin sets required');
  const sourceRecords=[];for(const n of sourceNames)sourceRecords.push(await json(path.join(source,n),manifestPins[n],signal));
  const validationRecords=[];for(const n of validationNames)validationRecords.push(await json(path.join(validation,n),validationPins[n],signal));
  const originalRequest=object(sourceRecords[0]!.value),tools=object(sourceRecords[2]!.value),prior=object(sourceRecords[3]!.value);
  const [offline,before,after,result]=validationRecords.map(x=>object(x.value));
  if(originalRequest!.policy!=='A'||originalRequest!.storageReadOffsetSamples!==0||!same(originalRequest!.expectedToc,identity.toc)||
      !['review-required','validated'].includes(String(prior!.status))||offline!.inputJob!==source||!same(offline!.toc,identity.toc)||
      offline!.storageReadOffsetSamples!==0||result!.kind!=='offline-ar-v2'||result!.status!=='review-required'||result!.calculationValid!==true||
      object(result!.external).status!=='not-run'||result!.ctdb!=='not-run'||result!.publicationImplemented!==false)
    throw new Error('Completed source/independent validation binding failed');
  if(!same(before,after))throw new Error('Independent validation snapshots differ');
  const historicalManifests=array(before!.manifests).map(object);
  if(historicalManifests.length!==sourceRecords.length||sourceRecords.some(s=>!historicalManifests.some(h=>same(h,s.snapshot))))
    throw new Error('Validation belongs to different source manifests');
  const historicalTools=array(before!.tools).map(object);
  if(historicalTools.length!==2||!isHash(tools.flacSHA256)||!isHash(tools.metaflacSHA256)||historicalTools[0]!.sha256!==tools!.flacSHA256||historicalTools[1]!.sha256!==tools!.metaflacSHA256)
    throw new Error('Independent tool history not bound');
  const inventory=sourceRecords[1]!.value;
  const entries=array(inventory).map(object),audio=array(result!.audio).map(object),historicalFiles=array(before!.files).map(object);
  if(new Set(entries.map(e=>String(e.path).replace(/\\/g,'/'))).size!==entries.length)throw new Error('Duplicate inventory entries');
  if(audio.length!==identity.toc.tracks.length||historicalFiles.length!==audio.length)throw new Error('Incomplete independent checks');
  const names=identity.toc.tracks.map(t=>`track-${String(t.number).padStart(2,'0')}`);
  if(!same((await readdir(source)).filter(n=>n.startsWith('track-')).sort(),names))throw new Error('Track directory mismatch');
  const files=[request.snapshot,...sourceRecords.map(x=>x.snapshot),...validationRecords.map(x=>x.snapshot)];
  for(const track of identity.toc.tracks){
    const n=String(track.number).padStart(2,'0'),relative=`track-${n}/${n}.flac`,file=path.join(source,relative);
    const matches=entries.filter(e=>typeof e.path==='string'&&e.path.replace(/\\/g,'/')===relative),a=audio[track.number-1]!;
    const current=await snapshot(file,signal);files.push(current);
    if(matches.length!==1||matches[0]!.sha256!==current.sha256||matches[0]!.bytes!==current.bytes||!same(historicalFiles[track.number-1],current)||
      a.track!==track.number||a.decodeOk!==true||a.md5Matches!==true||a.sha256!==current.sha256||a.sampleRate!==44100||a.bits!==16||a.channels!==2||
      a.declaredSamples!==track.expectedSamples||a.decodedSamples!==track.expectedSamples||!same(a.errors,[])||
      typeof a.pcmMD5!=='string'||!/^[a-f0-9]{32}$/.test(a.pcmMD5)||a.pcmMD5!==a.streamInfoMD5)throw new Error('Current source/independent audio checks differ');
    for(const name of await readdir(path.dirname(file))){
      const target=await plain(path.join(path.dirname(file),name)),info=await lstat(target);
      const allowed=name===`${n}.flac`||name===`${n}.flac.temp`&&info.size===0||/^(engine\.(stdout|stderr)|metadata-\d+\.(stdout|stderr)|decode-\d+\.stderr)\.log$/.test(name);
      if(!allowed||!info.isFile())throw new Error('Unexpected/partial source content');
    }
  }
  const expected=new Set(identity.toc.tracks.map(t=>{const n=String(t.number).padStart(2,'0');return `track-${n}/${n}.flac`;}));
  if(entries.some(e=>typeof e.path!=='string'||!expected.has(e.path.replace(/\\/g,'/'))&&!(e.bytes===0&&e.path.endsWith('.temp')&&expected.has(e.path.slice(0,-5).replace(/\\/g,'/')))))
    throw new Error('Unexpected inventory');
  signal.throwIfAborted();
  return {identity,source,validation,files,claim:digest(JSON.stringify([source.toLowerCase(),...sourceNames.map(n=>manifestPins[n])]))};
}

export async function assertUnchanged(input:MetadataInput,signal:AbortSignal):Promise<void>{
  for(const before of input.files)if(!same(before,await snapshot(before.file,signal)))throw new Error('Input changed after verification');
  signal.throwIfAborted();
}
