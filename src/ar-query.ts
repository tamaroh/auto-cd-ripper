import { AR_MAX_BYTES, describeArRequest, type ArRequest } from './ar-plan.js';
import { compareArV2, validateArCalculation, type ArReport } from './ar-records.js';
import type { ArCalculation } from './ar-v2.js';

export interface ArResponse {
  status: number; url: string; headers: Record<string, string>; body: AsyncIterable<Uint8Array>;
}
/** Future transport must disable redirects/credentials and settle only after owned I/O closes.
 * No implementation using fetch/http, live CLI option or default transport is supplied. */
export type ArTransport = (request: ArRequest, signal: AbortSignal) => Promise<ArResponse>;
export interface ArQueryResult {
  request: ArRequest; report: ArReport; responseBody: Uint8Array;
  responseStatus: number | null; safeToReleaseLock: boolean;
}
export async function queryArV2(calculation: ArCalculation, transport: ArTransport,
  options: { timeoutMs: number; signal?: AbortSignal }): Promise<ArQueryResult> {
  calculation = structuredClone(calculation); // Do not let caller changes during await alter the comparison.
  validateArCalculation(calculation); // Never contact a transport with incomplete local PCM evidence.
  if (!Number.isInteger(options.timeoutMs) || options.timeoutMs < 10 || options.timeoutMs > 30_000)
    throw new Error('Invalid AR query deadline');
  const request = describeArRequest(calculation.plan), controller = new AbortController();
  const chunks: Buffer[] = [];
  let bytes = 0, bodyComplete = false, responseStatus: number | null = null;
  let iterator: AsyncIterator<Uint8Array> | undefined;
  const failed = (note: string): ArReport => ({ status: 'unavailable', calculationVersion: 2,
    verificationOffsetSamples: calculation.plan.verificationOffsetSamples, note, candidates: [] });
  const guard = (): void => { if (controller.signal.aborted) throw new Error('AR query aborted/deadline'); };
  const abort = (): void => controller.abort(options.signal?.reason ?? 'aborted');
  options.signal?.addEventListener('abort', abort, { once: true });
  if (options.signal?.aborted) abort();
  const timer = setTimeout(() => controller.abort('deadline'), options.timeoutMs);
  let onAbort: () => void = () => {};
  const aborted = new Promise<ArReport>(resolve => {
    onAbort = () => resolve(failed('AR query aborted/deadline; I/O closure not proved'));
    controller.signal.addEventListener('abort', onAbort, { once: true });
    if (controller.signal.aborted) onAbort();
  });
  const operation = async (): Promise<ArReport> => {
    try {
      guard();
      // One immutable public-disc request. Never send PCM, file paths, hashes or a body.
      const response = await transport(request, controller.signal);
      guard(); responseStatus = response.status;
      if (response.url !== request.url || ![200, 404].includes(response.status)) throw new Error('Unexpected endpoint/status; no redirect or retry');
      const headers = new Map<string, string>();
      if (Object.keys(response.headers).length > 32) throw new Error('Too many response headers');
      for (const [name, value] of Object.entries(response.headers)) {
        if (!/^[a-z0-9-]+$/i.test(name) || name.length > 64 || typeof value !== 'string' || value.length > 512 || /[\r\n\0]/.test(value))
          throw new Error('Invalid/oversized response header');
        const key = name.toLowerCase();
        if (headers.has(key)) throw new Error('Duplicate response header');
        headers.set(key, value);
      }
      if (headers.has('location') || (headers.has('content-encoding') && headers.get('content-encoding') !== 'identity'))
        throw new Error('Redirect/compressed response rejected');
      const declared = headers.get('content-length');
      if (declared !== undefined && (!/^(0|[1-9]\d*)$/.test(declared) || Number(declared) > AR_MAX_BYTES))
        throw new Error('Invalid/oversized response length');
      iterator = response.body[Symbol.asyncIterator]();
      for (;;) {
        guard(); const item = await iterator.next(); guard();
        if (item.done) { bodyComplete = true; break; }
        if (!(item.value instanceof Uint8Array) || !item.value.byteLength || bytes + item.value.byteLength > AR_MAX_BYTES)
          throw new Error('Empty/oversized/invalid response chunk');
        bytes += item.value.byteLength;
        chunks.push(Buffer.from(item.value)); // Preserve bounded response bytes for a private job log.
      }
      if (declared !== undefined && Number(declared) !== bytes) throw new Error('Response length mismatch');
      if (response.status === 404) return { ...failed('AR disc not found'), status: 'not-found' };
      return compareArV2(calculation, Buffer.concat(chunks));
    } catch (e) { return failed(String(e)); }
  };
  try {
    let report = await Promise.race([operation(), aborted]);
    // Cancellation can win after EOF but before the operation's promise is delivered.
    if (controller.signal.aborted) report = failed('AR query aborted/deadline; result not accepted');
    return { request, report, responseStatus, responseBody: Buffer.concat(chunks),
      safeToReleaseLock: bodyComplete && !controller.signal.aborted };
  } finally {
    clearTimeout(timer); options.signal?.removeEventListener('abort', abort);
    controller.signal.removeEventListener('abort', onAbort);
    if (!bodyComplete) {
      controller.abort('stop');
      // Noncooperative transport/iterator must not hang the caller. Do not claim it closed.
      try { void iterator?.return?.().catch(() => {}); } catch { /* Unknown I/O remains unsafe to release. */ }
    }
  }
}
