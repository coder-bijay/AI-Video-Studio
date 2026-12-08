/** Rough speaking time: about 2.6 words a second, plus a short lead-out. */
export function estimateSpeechSeconds(text: string, speed = 1): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round((words / 2.6 / speed + 0.4) * 100) / 100);
}

/**
 * A 16-bit mono PCM WAV: a soft tone that pulses once per "word", so mock narration is audible
 * and has the right length without any provider.
 */
export function synthWav(durationSec: number, seed = 0, sampleRate = 22050): Uint8Array {
  const n = Math.round(durationSec * sampleRate);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 2, 40);
  const freq = 180 + (seed % 80);
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const envelope = Math.max(0, Math.sin(Math.PI * ((t * 2.6) % 1))) * 0.18;
    const fade = Math.min(1, t * 10, (durationSec - t) * 10);
    buf.writeInt16LE(
      Math.round(Math.sin(2 * Math.PI * freq * t) * envelope * fade * 32767),
      44 + i * 2,
    );
  }
  return new Uint8Array(buf);
}

/** Duration of a PCM WAV from its header, or null if it is not one. */
export function wavDuration(bytes: Uint8Array): number | null {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    b.length < 44 ||
    b.toString('ascii', 0, 4) !== 'RIFF' ||
    b.toString('ascii', 8, 12) !== 'WAVE'
  )
    return null;
  const byteRate = b.readUInt32LE(28);
  return byteRate ? b.readUInt32LE(40) / byteRate : null;
}
