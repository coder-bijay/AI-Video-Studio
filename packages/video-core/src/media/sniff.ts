export type UploadKind = 'AUDIO' | 'IMAGE' | 'VIDEO';

/** Upload allowlist (PRD §15): MIME → kind, size cap and extension. Anything else is refused. */
export const UPLOAD_TYPES = {
  'image/png': { kind: 'IMAGE', maxBytes: 20 * 1024 * 1024, extension: 'png' },
  'image/jpeg': { kind: 'IMAGE', maxBytes: 20 * 1024 * 1024, extension: 'jpg' },
  'image/webp': { kind: 'IMAGE', maxBytes: 20 * 1024 * 1024, extension: 'webp' },
  'audio/mpeg': { kind: 'AUDIO', maxBytes: 50 * 1024 * 1024, extension: 'mp3' },
  'audio/wav': { kind: 'AUDIO', maxBytes: 100 * 1024 * 1024, extension: 'wav' },
  'video/mp4': { kind: 'VIDEO', maxBytes: 500 * 1024 * 1024, extension: 'mp4' },
} as const satisfies Record<string, { kind: UploadKind; maxBytes: number; extension: string }>;
export type UploadMime = keyof typeof UPLOAD_TYPES;
export const UPLOAD_MIMES = Object.keys(UPLOAD_TYPES) as [UploadMime, ...UploadMime[]];

/** Bytes needed to recognise every allowed type. */
export const SNIFF_BYTES = 32;

const at = (b: Uint8Array, offset: number, sig: number[]) =>
  sig.every((v, i) => b[offset + i] === v);
const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));

/** Detect the real type from the file's first bytes; never trust the declared MIME or extension. */
export function sniffMime(b: Uint8Array): UploadMime | null {
  if (at(b, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (at(b, 0, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (at(b, 0, ascii('RIFF')) && at(b, 8, ascii('WEBP'))) return 'image/webp';
  if (at(b, 0, ascii('RIFF')) && at(b, 8, ascii('WAVE'))) return 'audio/wav';
  if (at(b, 0, ascii('ID3')) || (b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0))
    return 'audio/mpeg';
  if (at(b, 4, ascii('ftyp'))) return 'video/mp4';
  return null;
}
