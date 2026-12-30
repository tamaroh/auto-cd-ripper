import type { Toc } from '../src/model.js';
import { discIdentity } from '../src/metadata/discid.js';
export const fakeId=(n:number)=>`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
export function inventedToc(count=2):Toc {
  return {firstTrack:1,lastTrack:count,leadout:150+75*count,tracks:Array.from({length:count},(_,i)=>({
    number:i+1,offsetSectors:150+75*i,lengthSectors:75,expectedSamples:44100,
  }))};
}
export const credit=(name='作家甲',n=300,joinphrase='')=>({name,joinphrase,artist:{id:fakeId(n),name:'正規名'+name}});
export function medium(toc=inventedToc(),position=1) {
  const d=discIdentity(toc);
  return {position,format:'CD','track-count':toc.lastTrack,'track-offset':0,
    discs:[{id:d.id,sectors:toc.leadout,'offset-count':toc.lastTrack,offsets:toc.tracks.map(t=>t.offsetSectors)}],
    tracks:toc.tracks.map((t,i)=>({id:fakeId(100+i),number:String(i+1),position:i+1,title:'架空曲'+(i+1),
      recording:{id:fakeId(200+i),title:'録音用の別題'},'artist-credit':[credit('演奏家'+(i+1),400+i)]})),
  };
}
export function metadataFixture(count=2,releaseNumber=1){
  const toc=inventedToc(count),identity=discIdentity(toc),m=medium(toc);
  const lookup={...m.discs[0]!,releases:[{id:fakeId(releaseNumber)}]};
  const release={id:fakeId(releaseNumber),title:'架空のアルバム','artist-credit':[credit()],media:[m]};
  return {toc,identity,lookup,release};
}
