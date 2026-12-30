import { createHash } from 'node:crypto';
import type { Toc } from '../model.js';

export interface DiscIdentity { id: string; toc: Toc }
/** Existing independent all-audio TOC, never an optical read or a submission. */
export function discIdentity(input: Toc): DiscIdentity {
  const toc = structuredClone(input);
  if (toc.firstTrack !== 1 || !Number.isInteger(toc.lastTrack) || toc.lastTrack < 1 || toc.lastTrack > 99 ||
      toc.tracks.length !== toc.lastTrack || !Number.isInteger(toc.leadout) || toc.leadout > 450150)
    throw new Error('Unsupported all-audio TOC');
  for (let i = 0; i < toc.tracks.length; i++) {
    const t = toc.tracks[i]!, next = toc.tracks[i + 1]?.offsetSectors ?? toc.leadout;
    if (t.number !== i + 1 || !Number.isInteger(t.offsetSectors) || t.offsetSectors < 150 ||
        !Number.isInteger(t.lengthSectors) || t.lengthSectors <= 0 || next - t.offsetSectors !== t.lengthSectors ||
        t.expectedSamples !== t.lengthSectors * 588) throw new Error('Inconsistent independent TOC');
  }
  const hex = (n: number, width: number): string => n.toString(16).toUpperCase().padStart(width,'0');
  const offsets = [toc.leadout, ...toc.tracks.map(t=>t.offsetSectors), ...Array<number>(99-toc.tracks.length).fill(0)];
  const ascii = hex(toc.firstTrack,2)+hex(toc.lastTrack,2)+offsets.map(n=>hex(n,8)).join('');
  const id = createHash('sha1').update(ascii,'ascii').digest('base64').replace(/\+/g,'.').replace(/\//g,'_').replace(/=/g,'-');
  for (const t of toc.tracks) Object.freeze(t);
  Object.freeze(toc.tracks);Object.freeze(toc);
  return Object.freeze({id,toc});
}
