import type { Assessment, ExternalCheck, Toc, TrackRun } from './model.js';

export function assess(input: {
  toc: Toc; runs: TrackRun[]; external: ExternalCheck;
  stopped: boolean; deadline: boolean; tocUnchanged: boolean; unexpectedFiles: boolean;
}): Assessment {
  const issues: string[] = [];
  if (!input.tocUnchanged) issues.push('Independent TOC changed or could not be revalidated');
  if (input.unexpectedFiles) issues.push('Unexpected audio output or partial nonempty temp');
  if (input.runs.length !== input.toc.tracks.length) issues.push('Not all intended tracks completed');
  const seen = new Set<number>();
  for (const run of input.runs) {
    const expected = input.toc.tracks.find(t => t.number === run.track);
    if (!expected || seen.has(run.track)) issues.push(`Unexpected/duplicate track ${run.track}`);
    seen.add(run.track);
    if (run.process.code !== 0 || run.process.termination !== 'none' || run.process.error || !run.process.safeToReleaseLock)
      issues.push(`Track ${run.track}: process did not finish normally`);
    // Phase 1 proved that timeout/error diagnostics can appear on stdout with exit 0.
    if (/(?:error|warning|timeout|timed out|skipp|abort|cancel|failed|couldn.t|fallback)/i.test(run.process.stdout + run.process.stderr))
      issues.push(`Track ${run.track}: engine diagnostic requires review`);
    const audio = run.audio;
    if (!audio || !audio.decodeOk || !audio.md5Matches || audio.errors.length || audio.sampleRate !== 44100 ||
        audio.bits !== 16 || audio.channels !== 2 || !expected ||
        audio.declaredSamples !== expected.expectedSamples || audio.decodedSamples !== expected.expectedSamples)
      issues.push(`Track ${run.track}: independent format/decode/TOC-length check failed`);
  }
  if (input.deadline) issues.push('Deadline reached');
  if (input.stopped) issues.push('Stop requested; this is not a completed album');
  const status: Assessment['status'] = input.stopped && !input.deadline ? 'stopped'
    : issues.length ? 'failed'
    : input.external.status === 'matched' && Number.isSafeInteger(input.external.verificationOffsetSamples)
      ? 'validated' : 'review-required';
  if (status === 'review-required') issues.push(`External comparison: ${input.external.status}`);
  return { status, issues, external: input.external, storageReadOffsetSamples: 0,
    discEdgeRecoveryProven: false, publicationImplemented: false };
}
