/**
 * Phase 14 — malware scanning with ClamAV (free) over clamd's INSTREAM protocol. No dependencies.
 *
 *   → "zINSTREAM\0", then chunks of [4-byte big-endian length][bytes], then a zero-length chunk
 *   ← "stream: OK\0" | "stream: <Signature> FOUND\0" | "INSTREAM size limit exceeded. ERROR\0" | "... ERROR\0"
 *
 * Only a definite "OK" counts as clean. Anything else (a signature, an error, a size limit, a
 * timeout, a dropped connection) is reported so the caller can fail closed.
 */
import net from 'node:net';

export type ScanVerdict = { clean: true } | { clean: false; signature: string };

export class ScannerUnavailableError extends Error {}
export class ScanRefusedError extends Error {}

export interface ClamdOptions {
  host: string;
  port: number;
  timeoutMs?: number;
  /** Bytes per INSTREAM chunk (clamd's StreamMaxLength applies to the total). */
  chunkSize?: number;
}

/** Parses clamd's reply to INSTREAM. */
export function parseClamdReply(raw: string): ScanVerdict {
  const reply = raw.replace(/\0/g, '').trim();
  if (reply === 'stream: OK') return { clean: true };
  const found = /^stream: (.+) FOUND$/.exec(reply);
  if (found) return { clean: false, signature: found[1]!.slice(0, 200) };
  throw new ScanRefusedError(`Scanner refused the file: ${reply.slice(0, 200) || 'empty reply'}`);
}

/** Streams the data to clamd and returns its verdict. */
export function scanStream(data: AsyncIterable<Uint8Array> | Uint8Array, opts: ClamdOptions): Promise<ScanVerdict> {
  const chunkSize = opts.chunkSize ?? 64 * 1024;
  return new Promise((resolve, reject) => {
    let settled = false;
    let reply = '';
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      fn();
    };
    const socket = net.connect({ host: opts.host, port: opts.port });
    const timer = setTimeout(() => done(() => reject(new ScannerUnavailableError('Malware scanner timed out'))), opts.timeoutMs ?? 120_000);
    socket.on('error', (e) => done(() => reject(new ScannerUnavailableError(`Malware scanner unreachable: ${e.message}`))));
    socket.on('data', (d) => {
      reply += d.toString('utf8');
      // clamd may answer early (e.g. size limit exceeded) before we finish sending.
      if (reply.includes('\0')) {
        try {
          const verdict = parseClamdReply(reply);
          done(() => resolve(verdict));
        } catch (e) {
          done(() => reject(e));
        }
      }
    });
    socket.on('close', () => done(() => reject(new ScannerUnavailableError('Malware scanner closed the connection without a verdict'))));

    const write = (buf: Uint8Array) =>
      new Promise<void>((ok, fail) => {
        if (settled) return ok();
        socket.write(buf, (e) => (e ? fail(e) : ok()));
      });
    const frame = async (buf: Uint8Array) => {
      for (let off = 0; off < buf.length; off += chunkSize) {
        const part = buf.subarray(off, Math.min(off + chunkSize, buf.length));
        const len = Buffer.alloc(4);
        len.writeUInt32BE(part.length);
        await write(len);
        await write(part);
      }
    };
    socket.once('connect', () => {
      void (async () => {
        await write(Buffer.from('zINSTREAM\0'));
        if (data instanceof Uint8Array) await frame(data);
        else for await (const chunk of data) await frame(chunk);
        await write(Buffer.alloc(4)); // zero-length chunk: end of stream
      })().catch((e: Error) => done(() => reject(new ScannerUnavailableError(`Malware scan failed while sending: ${e.message}`))));
    });
  });
}

/** clamd liveness: "zPING\0" → "PONG". */
export function pingClamd(opts: ClamdOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: opts.host, port: opts.port });
    const finish = (v: boolean) => {
      socket.destroy();
      resolve(v);
    };
    socket.setTimeout(opts.timeoutMs ?? 3000, () => finish(false));
    socket.on('error', () => finish(false));
    socket.on('connect', () => socket.write('zPING\0'));
    socket.on('data', (d) => finish(d.toString().replace(/\0/g, '').trim() === 'PONG'));
  });
}
