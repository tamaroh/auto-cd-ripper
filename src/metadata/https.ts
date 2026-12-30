import { Agent, request as nodeRequest, type RequestOptions } from 'node:https';
import type { ClientRequest, IncomingMessage } from 'node:http';
import { checkServerIdentity, rootCertificates, type TLSSocket } from 'node:tls';
import { canonical, MB_MAX_BYTES, MB_HTTP_TIMEOUT_MS, MetadataIoError, type MbTransport, type MbResponse } from './http.js';

/** Only the native request call is injectable. No URL, TLS or proxy configuration port. */
export type HttpsRequestPort = (options: RequestOptions, response: (r: IncomingMessage) => void) => ClientRequest;
const DEADLINE_MS = MB_HTTP_TIMEOUT_MS;
const CLOSE_MS = 250;

function responseHeaders(response: IncomingMessage): Record<string,string> {
  const raw = response.rawHeaders;
  if (raw.length % 2 || raw.length > 64) throw new Error('Invalid raw header count');
  const result: Record<string,string> = Object.create(null);
  for (let i = 0; i < raw.length; i += 2) {
    const key = raw[i]!, value = raw[i+1]!, name = key.toLowerCase();
    if (!/^[a-z0-9-]{1,64}$/i.test(key) || value.length > 512 || /[\r\n\0]/.test(value) || name in result)
      throw new Error('Invalid/duplicate raw header');
    result[name] = value;
  }
  if (result.location !== undefined || result['content-encoding'] !== undefined && result['content-encoding'] !== 'identity')
    throw new Error('Redirect/compression rejected');
  const length = result['content-length'];
  if (length !== undefined && (!/^(0|[1-9]\d*)$/.test(length) || Number(length) > MB_MAX_BYTES))
    throw new Error('Invalid response size');
  if (result['transfer-encoding'] !== undefined && (result['transfer-encoding'] !== 'chunked' || length !== undefined))
    throw new Error('Ambiguous/unsupported response framing');
  if (result.trailer !== undefined) throw new Error('Trailers unsupported');
  return result;
}

/** Not connected to CLI/jobs. Construction/import does not initiate network activity. */
export function musicBrainzHttps(port: HttpsRequestPort = nodeRequest): MbTransport {
  return async (plan, signal,observe) => {
    const fixed = canonical(plan); // Reconstruct immutable URL/method/headers at the send boundary.
    signal.throwIfAborted();
    const url = new URL(fixed.url);
    // Private per-request agent: never globalAgent, environment proxies, pooling or TLS sessions.
    const agent = new Agent({keepAlive:false, maxCachedSessions:0, proxyEnv:{}});
    const options: RequestOptions = {
      protocol:'https:', hostname:'musicbrainz.org', port:443, servername:'musicbrainz.org',
      method:'GET', path:url.pathname + url.search, agent,
      headers:{...fixed.headers, Host:'musicbrainz.org', Connection:'close'},
      rejectUnauthorized:true, checkServerIdentity, ca:[...rootCertificates], minVersion:'TLSv1.2',
      maxHeaderSize:16384, insecureHTTPParser:false, joinDuplicateHeaders:false,
    };
    return new Promise<MbResponse>((resolve,reject) => {
      let req: ClientRequest | undefined, res: IncomingMessage | undefined;
      let requestClosed = false, responseClosed = false, ended = false, stopping = false, settled = false;
      let failure: Error | undefined, closeTimer: ReturnType<typeof setTimeout> | undefined;
      let size = 0, parsedHeaders: Record<string,string> = {};
      const pieces: Buffer[] = [], sockets = new Map<TLSSocket,boolean>();
      const clean = () => {
        clearTimeout(deadline); clearTimeout(closeTimer); signal.removeEventListener('abort',abort);
        agent.destroy(); // No pooled connection survives a result.
      };
      const finish = (uncertain: boolean) => {
        if (settled) return;
        settled = true; clean();
        if(!uncertain)observe?.({stage:'closed'});
        if (failure || uncertain) reject(new MetadataIoError(failure?.message ?? 'HTTPS closure unconfirmed',uncertain));
        else {
          const bytes = Buffer.concat(pieces);
          resolve({status:res!.statusCode!, url:fixed.url, headers:parsedHeaders,
            body:(async function*(){if(bytes.length) yield bytes;})()});
        }
      };
      const check = () => {
        if (stopping && requestClosed && (!res || responseClosed) && [...sockets.values()].every(Boolean)) finish(false);
      };
      const stop = (error?: Error) => {
        if (settled) return;
        failure ??= error;
        if (!stopping) {
          stopping = true;
          closeTimer = setTimeout(() => finish(true),CLOSE_MS);
          // destroyed flags are requests for closure, not evidence. Observe close events separately.
          try {res?.destroy(); req?.destroy(); for (const socket of sockets.keys()) socket.destroy(); agent.destroy();}
          catch {failure ??= new Error('HTTPS destroy failed');}
        }
        check();
      };
      const abort = () => stop(new Error('HTTPS aborted'));
      const deadline = setTimeout(() => stop(new Error('HTTPS absolute deadline')),DEADLINE_MS);
      signal.addEventListener('abort',abort,{once:true});
      try {
        // canonical() above produces a fresh fixed plan; nothing from env/config is merged into options.
        req = port(options,response => {
          res = response;
          observe?.({stage:'response',status:res.statusCode??null});
          res.on('error',() => stop(new Error('HTTPS response error')));
          res.on('aborted',() => stop(new Error('HTTPS response aborted')));
          res.on('close',() => {responseClosed = true; if (!ended && !stopping) stop(new Error('HTTPS response closed before EOF')); check();});
          if (stopping || settled) {res.destroy(); return;}
          try {
            if (sockets.size !== 1 || !sockets.has(res.socket as TLSSocket) || !(res.socket as TLSSocket).encrypted || !(res.socket as TLSSocket).authorized)
              throw new Error('Authenticated single TLS socket required');
            if (![200,404,429,503].includes(res.statusCode ?? 0)) throw new Error('HTTPS status rejected; no redirect/retry');
            parsedHeaders = responseHeaders(res);
            if (res.statusCode === 200 && !/^application\/json(?:;\s*charset=utf-8)?$/i.test(parsedHeaders['content-type'] ?? ''))
              throw new Error('JSON content type required');
          } catch(e) {stop(e instanceof Error ? e : new Error('Invalid response')); return;}
          res.on('data',(chunk: Buffer) => {
            if (stopping || settled) return;
            if (!Buffer.isBuffer(chunk) || size + chunk.length > MB_MAX_BYTES) {stop(new Error('HTTPS response exceeds limit')); return;}
            size += chunk.length; pieces.push(Buffer.from(chunk));
          });
          res.on('end',() => {
            if (stopping || settled) return;
            ended = true;
            const length = parsedHeaders['content-length'];
            if (!res!.complete || res!.rawTrailers.length || length !== undefined && Number(length) !== size)
              stop(new Error('Incomplete HTTP message/length/trailers'));
            else if (signal.aborted) abort();
            else stop(); // EOF is not socket closure: close all owned resources before exposing body.
          });
        });
        req.on('error',() => stop(new Error('HTTPS request error')));
        req.on('close',() => {requestClosed = true; if (!stopping) stop(new Error('HTTPS request closed before completion')); check();});
        req.on('socket',(socket: TLSSocket) => {
          sockets.set(socket,false);
          socket.on('error',() => stop(new Error('HTTPS socket error')));
          socket.on('close',() => {sockets.set(socket,true); if (!stopping) stop(new Error('HTTPS socket closed before completion')); check();});
          if (stopping || settled || sockets.size !== 1 || !socket.encrypted) {
            socket.destroy(); stop(new Error('Unexpected HTTPS socket')); return;
          }
        });
        req.on('upgrade',(_response, socket) => {socket.destroy(); stop(new Error('HTTP upgrade rejected'));});
        req.on('connect',(_response, socket) => {socket.destroy(); stop(new Error('HTTP CONNECT rejected'));});
        if (signal.aborted) abort();
        else req.end(); // No write, no end(data), cookies, authorization, redirect or fallback.
      } catch(e) {
        if (!req) requestClosed = true;
        stop(e instanceof Error ? e : new Error('HTTPS request failed'));
      }
    });
  };
}
