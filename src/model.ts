export interface Device {
  pnpDeviceId: string; name: string; drive: string; mediaLoaded: boolean;
}
export interface TocTrack { number: number; offsetSectors: number; lengthSectors: number; expectedSamples: number }
export interface Toc { firstTrack: number; lastTrack: number; leadout: number; tracks: TocTrack[] }
export type Termination = 'none' | 'deadline' | 'aborted' | 'output-limit' | 'error' | 'drain-timeout' | 'not-started';
export interface ProcessResult {
  code: number | null; signal: string | null; termination: Termination;
  stdout: string; stderr: string; error: string | null;
  pid: number | null; processState: 'not-started' | 'exited' | 'unknown';
  drainComplete: boolean; safeToReleaseLock: boolean;
  bindingEvidence?: { device: Device; enginePath: string; toc: Toc };
}
export interface AudioCheck {
  track: number; decodeOk: boolean; sampleRate: number; bits: number; channels: number;
  declaredSamples: number; decodedSamples: number; md5Matches: boolean; sha256: string;
  errors: string[];
  pcmMD5?: string; streamInfoMD5?: string;
}
export interface TrackRun { track: number; process: ProcessResult; audio: AudioCheck | null }
export interface ExternalCheck {
  status: 'matched' | 'mismatch' | 'unavailable' | 'not-run';
  verificationOffsetSamples: number | null; note: string;
}
export interface Assessment {
  status: 'validated' | 'review-required' | 'failed' | 'stopped';
  issues: string[]; external: ExternalCheck; storageReadOffsetSamples: 0;
  discEdgeRecoveryProven: false; publicationImplemented: false;
}
export class StopControl {
  requested = false;
  forcedReason: 'cancel' | 'deadline' | null = null;
  private readonly controller = new AbortController();
  get signal(): AbortSignal { return this.controller.signal; }
  requestBoundary(): void { this.requested = true; }
  force(reason: 'cancel' | 'deadline'): void {
    this.requested = true;
    if (this.forcedReason !== null) return;
    this.forcedReason = reason;
    this.controller.abort(reason);
  }
}
export const notRun: ExternalCheck = {
  status: 'not-run', verificationOffsetSamples: null,
  note: 'Online verification is not implemented in this first Phase 2 slice.',
};
