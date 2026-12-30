import {discIdentity} from '../metadata/discid.js';
import {inspectDiscLookup,resolveRelease,mbid} from '../metadata/resolve.js';
import {windowsComponentIssues,componentCollisions} from '../metadata/windows.js';
import type {Toc} from '../model.js';

export interface TagSelection {
  toc:Toc;lookup:unknown;release:unknown;
  adopt:{releaseId:string;discNumber:number};outputNames:string[];
}
export interface PlannedTrack {track:number;expectedSamples:number;outputName:string;tags:[string,string][]}
export function validateOutputNames(names:string[],count:number):void {
  if(!Array.isArray(names)||names.length!==count||componentCollisions(names))throw Error('Output name count/case/Unicode collision');
  for(const name of names)if(typeof name!=='string'||windowsComponentIssues(name).length||!name.endsWith('.flac')||name.length>100||name.startsWith('-'))throw Error('Unsafe explicit Windows FLAC basename');
}
/** Replay strict resolution, then explicitly adopt one release/medium. Display tags never become paths. */
export function planTags(input:TagSelection):PlannedTrack[] {
  const identity=discIdentity(input.toc),candidates=inspectDiscLookup(identity,input.lookup);
  const releaseId=mbid(input.adopt.releaseId);
  if(!candidates.detailRequired||candidates.releaseCandidates.length!==1||candidates.releaseCandidates[0]!==releaseId)
    throw Error('One exact release must be explicitly adopted');
  const resolution=resolveRelease(identity,releaseId,input.release),m=resolution.selected;
  if(resolution.status!=='resolved'||!m||resolution.mediumCandidates.length!==1||m.discNumber!==input.adopt.discNumber)
    throw Error('One exact complete medium must be explicitly adopted');
  validateOutputNames(input.outputNames,m.tracks.length);
  const display=(credits:typeof m.credits)=>credits.map(c=>c.name+c.joinphrase).join('');
  return m.tracks.map((t,index)=>({track:t.position,expectedSamples:identity.toc.tracks[index]!.expectedSamples,outputName:input.outputNames[index]!,tags:[
    ['ALBUM',m.title],['TITLE',t.title],['ARTIST',display(t.credits)],['ALBUMARTIST',display(m.credits)],
    ['TRACKNUMBER',String(t.position)],['TRACKTOTAL',String(m.tracks.length)],['TOTALTRACKS',String(m.tracks.length)],
    ['DISCNUMBER',String(m.discNumber)],['DISCTOTAL',String(m.discCount)],['TOTALDISCS',String(m.discCount)],
    ['MUSICBRAINZ_ALBUMID',m.releaseId],['MUSICBRAINZ_RELEASETRACKID',t.id],['MUSICBRAINZ_TRACKID',t.recordingId],
    ...t.credits.map(c=>['MUSICBRAINZ_ARTISTID',c.artistId] as [string,string]),
    ...m.credits.map(c=>['MUSICBRAINZ_ALBUMARTISTID',c.artistId] as [string,string]),
  ]}));
}
export function tagText(tags:readonly [string,string][]):string {
  if(!tags.length||tags.length>80)throw Error('Invalid tag count');
  return tags.map(([key,value])=>{
    if(!/^[A-Z][A-Z0-9_]{0,40}$/.test(key)||!value||value.length>8192||/[\r\n\0]/.test(value))throw Error('Invalid single-line UTF-8 tag');
    for(const c of value)if(c.length===1&&c.charCodeAt(0)>=0xd800&&c.charCodeAt(0)<=0xdfff)throw Error('Malformed Unicode tag');
    return key+'='+value+'\n';
  }).join('');
}
/** Order-independent multiset comparison: repeated artist IDs are intentional; unknown/duplicate fields fail. */
export function checkReadback(text:string,tags:readonly [string,string][]):void {
  if(Buffer.byteLength(text,'utf8')>128*1024||!text.endsWith('\n')||text.includes('\0'))throw Error('Invalid tag readback');
  const actual=text.replace(/\r\n/g,'\n').slice(0,-1).split('\n').sort();
  const expected=tagText(tags).slice(0,-1).split('\n').sort();
  if(JSON.stringify(actual)!==JSON.stringify(expected))throw Error('Tag readback mismatch');
}
