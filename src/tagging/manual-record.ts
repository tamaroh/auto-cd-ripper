import {discIdentity} from '../metadata/discid.js';
import {digest} from '../metadata/private-store.js';
import {validateOutputNames,tagText,type PlannedTrack} from './plan.js';
import type {Toc} from '../model.js';

export interface ManualRecord {
  version:1;provenance:'manual-review';album:string;albumArtist:string;discNumber:number;discCount:number;toc:Toc;
  tracks:{number:number;title:string;artist:string;sourceFile:string;sourceSHA256:string;outputName:string}[];
}
export interface ManualSelection {
  toc:Toc;outputNames:string[];
  manual:{record:ManualRecord;recordSHA256:string;contentPin:string;userConfirmed:true};
}
function exact(v:unknown,keys:string[]):void {
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).sort().join()!==keys.sort().join())throw Error('Unknown manual record fields; no inferred identifiers');
}
function text(v:unknown):void {
  if(typeof v!=='string'||!v.trim()||v.length>1024||/[\u0000-\u001f\u007f]/u.test(v))throw Error('Explicit single-line manual text required');
  for(const c of v)if(c.length===1&&c.charCodeAt(0)>=0xd800&&c.charCodeAt(0)<=0xdfff)throw Error('Malformed manual Unicode');
}
/** Human-reviewed display strings stay literal, independent of safe output basenames; no MBID fields accepted. */
export function validateManualRecord(record:ManualRecord):void {
  exact(record,['version','provenance','album','albumArtist','discNumber','discCount','toc','tracks']);
  if(record.version!==1||record.provenance!=='manual-review')throw Error('Manual provenance required');
  text(record.album);text(record.albumArtist);
  if(!Number.isInteger(record.discCount)||record.discCount<1||record.discCount>20||!Number.isInteger(record.discNumber)||record.discNumber<1||record.discNumber>record.discCount)throw Error('Explicit valid disc position/count required');
  exact(record.toc,['firstTrack','lastTrack','leadout','tracks']);
  for(const t of record.toc.tracks)exact(t,['number','offsetSectors','lengthSectors','expectedSamples']);
  const identity=discIdentity(record.toc);
  if(!Array.isArray(record.tracks)||record.tracks.length!==identity.toc.tracks.length)throw Error('Manual track count/TOC mismatch');
  for(const [i,t] of record.tracks.entries()){
    exact(t,['number','title','artist','sourceFile','sourceSHA256','outputName']);
    if(t.number!==i+1)throw Error('Manual track order mismatch');text(t.title);text(t.artist);text(t.sourceFile);
    if(!/^[a-f0-9]{64}$/.test(t.sourceSHA256))throw Error('Confirmed source pin required');
  }
  validateOutputNames(record.tracks.map(t=>t.outputName),record.tracks.length);
}
export const manualContentPin=(record:ManualRecord):string=>digest(JSON.stringify(record));
/** UX helper: user supplies display fields; TOC/source pins come from already confirmed local inputs. */
export function composeManualRecord(fields:{album:string;albumArtist:string;discNumber:number;discCount:number;tracks:{number:number;title:string;artist:string}[]},
  bound:{toc:Toc;sources:{track:number;file:string;sha256:string}[];outputNames:string[]}):ManualRecord {
  exact(fields,['album','albumArtist','discNumber','discCount','tracks']);
  if(!Array.isArray(fields.tracks)||fields.tracks.length!==bound.sources.length||fields.tracks.length!==bound.outputNames.length)throw Error('Manual fields/source count mismatch');
  const record:ManualRecord={version:1,provenance:'manual-review',album:fields.album,albumArtist:fields.albumArtist,discNumber:fields.discNumber,discCount:fields.discCount,toc:structuredClone(bound.toc),
    tracks:fields.tracks.map((t,i)=>{exact(t,['number','title','artist']);const source=bound.sources[i]!;
      if(t.number!==source.track)throw Error('Manual fields/source order mismatch');
      return {...t,sourceFile:source.file,sourceSHA256:source.sha256,outputName:bound.outputNames[i]!};})};
  validateManualRecord(record);return record;
}
export function planManualTags(selection:ManualSelection,sources:{track:number;file:string;sha256:string}[]):PlannedTrack[]{
  const m=selection.manual;
  exact(m,['record','recordSHA256','contentPin','userConfirmed']);validateManualRecord(m.record);
  if(m.userConfirmed!==true||!/^[a-f0-9]{64}$/.test(m.recordSHA256)||m.contentPin!==manualContentPin(m.record)||
    JSON.stringify(selection.toc)!==JSON.stringify(m.record.toc)||JSON.stringify(selection.outputNames)!==JSON.stringify(m.record.tracks.map(t=>t.outputName))||
    JSON.stringify(sources)!==JSON.stringify(m.record.tracks.map(t=>({track:t.number,file:t.sourceFile,sha256:t.sourceSHA256}))))throw Error('Manual confirmation/TOC/source binding changed');
  return m.record.tracks.map((t,i)=>{
    const tags:[string,string][]=[['ALBUM',m.record.album],['ALBUMARTIST',m.record.albumArtist],['TITLE',t.title],['ARTIST',t.artist],
      ['TRACKNUMBER',String(t.number)],['TRACKTOTAL',String(m.record.tracks.length)],['TOTALTRACKS',String(m.record.tracks.length)],
      ['DISCNUMBER',String(m.record.discNumber)],['DISCTOTAL',String(m.record.discCount)],['TOTALDISCS',String(m.record.discCount)]];
    tagText(tags);return {track:t.number,expectedSamples:selection.toc.tracks[i]!.expectedSamples,outputName:t.outputName,tags};
  });
}
