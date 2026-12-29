import type { DiscIdentity } from './discid.js';
import { windowsComponentIssues } from './windows.js';

export interface Credit { name: string; joinphrase: string; artistId: string; artistName: string }
export interface TrackMetadata { position: number; number: string; title: string; id: string; recordingId: string; credits: Credit[] }
export interface Metadata { releaseId: string; title: string; credits: Credit[]; discNumber: number; discCount: number; tracks: TrackMetadata[] }
export interface Resolution {
  status: 'resolved'|'ambiguous'|'not-found'|'review-required'|'unavailable';
  lookupKind: 'exact-discid'|'approximate-toc'; selected: Metadata|null;
  detailRequired: boolean;
  releaseCandidates: string[]; mediumCandidates: number[]; issues: string[];
  ripVerification: 'review-required'; tagWritingImplemented: false; publicationImplemented: false;
}
export function outcome(status: Resolution['status'], issues: string[]=[]): Resolution {
  return {status,lookupKind:'exact-discid',selected:null,detailRequired:false,releaseCandidates:[],mediumCandidates:[],issues,
    ripVerification:'review-required',tagWritingImplemented:false,publicationImplemented:false};
}
function object(value: unknown): Record<string,unknown> {
  if (!value || typeof value!=='object' || Array.isArray(value)) throw new Error('Missing metadata object');
  return value as Record<string,unknown>;
}
function array(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value)||value.length>max) throw new Error('Missing/oversized metadata array');
  return value;
}
function text(value: unknown): string {
  if (typeof value!=='string'||!value.trim()||value.length>1024||/[\u0000-\u001f\u007f]/u.test(value))
    throw new Error('Missing/invalid metadata text');
  for(const c of value)if(c.length===1&&c.charCodeAt(0)>=0xd800&&c.charCodeAt(0)<=0xdfff)throw new Error('Malformed Unicode metadata');
  return value;
}
export function mbid(value: unknown): string {
  const id=text(value);
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) throw new Error('Invalid MBID');
  return id.toLowerCase();
}
function integer(value: unknown, max: number): number {
  if (typeof value!=='number'||!Number.isInteger(value)||value<1||value>max) throw new Error('Invalid metadata position/count');
  return value;
}
function credits(value: unknown): Credit[] {
  const entries=array(value,32);
  if (!entries.length) throw new Error('Missing artist credits');
  if(object(entries.at(-1)).joinphrase!=='')throw new Error('Incomplete final artist credit');
  return entries.map(v=>{
    const c=object(v), a=object(c.artist);
    if (typeof c.joinphrase!=='string'||c.joinphrase.length>128||/[\u0000-\u001f\u007f]/u.test(c.joinphrase))
      throw new Error('Unknown/invalid artist joinphrase');
    return {name:text(c.name),joinphrase:c.joinphrase,artistId:mbid(a.id),artistName:text(a.name)};
  });
}
function checkDisc(identity: DiscIdentity, value: unknown): void {
  const disc=object(value), offsets=array(disc.offsets,99);
  if (disc.id!==identity.id||disc.sectors!==identity.toc.leadout||disc['offset-count']!==identity.toc.tracks.length||
      offsets.length!==identity.toc.tracks.length||offsets.some((x,i)=>x!==identity.toc.tracks[i]!.offsetSectors))
    throw new Error('Disc ID / full independent TOC mismatch');
}
/** Exact non-MBID lookup returns all associated releases. Approximation never selects. */
export function inspectDiscLookup(identity: DiscIdentity, value: unknown, kind: Resolution['lookupKind']='exact-discid'): Resolution {
  if (kind==='approximate-toc') return {...outcome('review-required',['Approximate candidates require manual review']),lookupKind:kind};
  try {
    checkDisc(identity,value);
    const root=object(value);
    if ('cdstub' in root || 'release-list' in root) throw new Error('Stub/approximate envelope rejected');
    const ids=array(root.releases,25).map(v=>mbid(object(v).id));
    if(('release-count' in root&&root['release-count']!==ids.length)||('release-offset' in root&&root['release-offset']!==0))
      throw new Error('Incomplete candidate list');
    if (new Set(ids).size!==ids.length) throw new Error('Duplicate release references');
    const r=outcome(ids.length>1?'ambiguous':ids.length===0?'not-found':'review-required');
    r.releaseCandidates=ids;
    if(ids.length===1){r.detailRequired=true;r.issues.push('Full release detail required');}
    return r;
  }catch(e){return outcome('review-required',[String(e)]);}
}
/** Only complete, exact, one-release/one-medium metadata can resolve. No title/credit fallback. */
export function resolveRelease(identity: DiscIdentity, releaseId: string, value: unknown): Resolution {
  const result=outcome('review-required');result.releaseCandidates=[releaseId];
  try {
    const release=object(value);
    if (mbid(release.id)!==releaseId) throw new Error('Release detail identity mismatch');
    const title=text(release.title), albumCredits=credits(release['artist-credit']), media=array(release.media,20).map(object);
    if (!media.length) throw new Error('Missing release media');
    const candidates: {medium:Record<string,unknown>;position:number}[]=[];
    for(let i=0;i<media.length;i++) {
      const m=media[i]!, position=integer(m.position,20);
      if(position!==i+1)throw new Error('Incomplete/out-of-order medium positions');
      text(m.format);integer(m['track-count'],999);
      for(const d of array(m.discs,99)) {
        const disc=object(d);
        if(typeof disc.id!=='string'||!/^[A-Za-z0-9._]{27}-$/.test(disc.id))throw new Error('Invalid medium Disc ID');
        if(disc.id===identity.id){checkDisc(identity,disc);candidates.push({medium:m,position});}
      }
    }
    result.mediumCandidates=candidates.map(c=>c.position);
    if(candidates.length!==1) {
      result.status=candidates.length>1?'ambiguous':'review-required';result.issues.push('No unique exact medium');return result;
    }
    const {medium,position}=candidates[0]!;
    if(medium.format!=='CD'||'pregap' in medium||'data-tracks' in medium||medium['track-offset']!==0||
        medium['track-count']!==identity.toc.tracks.length) throw new Error('Unsupported/incomplete/mismatched audio CD medium');
    const rawTracks=array(medium.tracks,99);
    if(rawTracks.length!==identity.toc.tracks.length)throw new Error('Track count mismatch');
    const tracks=rawTracks.map((v,i)=>{
      const t=object(v), recording=object(t.recording), number=text(t.number);
      if(integer(t.position,99)!==i+1||!/^\d{1,3}$/.test(number)||Number(number)!==i+1)throw new Error('Track order/number mismatch');
      return {position:i+1,number,title:text(t.title),id:mbid(t.id),recordingId:mbid(recording.id),credits:credits(t['artist-credit'])};
    });
    if(new Set(tracks.map(t=>t.id)).size!==tracks.length)throw new Error('Duplicate track MBIDs');
    const components=[title,albumCredits.map(c=>c.name+c.joinphrase).join(''),...tracks.flatMap(t=>[t.title,t.credits.map(c=>c.name+c.joinphrase).join('')])];
    for(const component of components)if(windowsComponentIssues(component).length)throw new Error('Metadata is unsafe for a Windows path component; no automatic rewrite');
    result.selected={releaseId,title,credits:albumCredits,discNumber:position,discCount:media.length,tracks};
    result.status='resolved';return result;
  }catch(e){result.issues.push(String(e));return result;}
}
