import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { Language } from '@avs/shared-types';
import type { VoiceProvider } from './index';
import type { VoiceOption } from './voice';

const run = promisify(execFile);

/** macOS's child voice: free, offline, and the default here because the studio makes kids' videos. */
export const MAC_DEFAULT_VOICE = 'Junior';
/** `say` speaks about 175 words a minute at its normal rate; pace scales that. */
const BASE_RATE = 175;

/** One line of `say -v ?`: "Junior              en_US    # Hello! My name is Junior." */
export function parseSayVoices(out: string): VoiceOption[] {
  const voices: VoiceOption[] = [];
  for (const line of out.split('\n')) {
    const m = /^(.+?)\s{2,}([a-z]{2,3}_[A-Z0-9]{2,3})\s+#/.exec(line.trim());
    if (!m) continue;
    const [, name, locale] = m as unknown as [string, string, string];
    const labels: Record<string, string> = { language: locale };
    if (name === MAC_DEFAULT_VOICE) labels.age = 'child';
    voices.push({ id: name, name, category: 'macOS', labels, previewUrl: null });
  }
  return voices;
}

/**
 * Free narration from the macOS `say` command, converted to MP3 with FFmpeg. Only works where the
 * workers run on a Mac (local development); hosted Linux servers use ElevenLabs or stay silent.
 * Text goes through a file and arguments are passed as an array: nothing reaches a shell.
 */
export class MacSayVoiceProvider implements VoiceProvider {
  readonly name = 'macos-say';
  readonly model = 'say';
  readonly defaultVoiceId = MAC_DEFAULT_VOICE;
  private known: Set<string> | null = null;

  constructor(private readonly opts: { ffmpegPath: string; tmpDir: string; sayPath?: string }) {}

  async listVoices(): Promise<VoiceOption[]> {
    const { stdout } = await run(this.opts.sayPath ?? 'say', ['-v', '?']);
    const all = parseSayVoices(stdout);
    this.known = new Set(all.map((v) => v.id));
    // Child voice first, then the rest alphabetically.
    return all.sort((a, b) => Number(b.id === MAC_DEFAULT_VOICE) - Number(a.id === MAC_DEFAULT_VOICE) || a.name.localeCompare(b.name));
  }

  async synthesize(text: string, o: { voiceId: string; language: Language; pace?: number }): Promise<Buffer> {
    if (!this.known) await this.listVoices();
    const voice = this.known!.has(o.voiceId) ? o.voiceId : MAC_DEFAULT_VOICE;
    const dir = join(this.opts.tmpDir, `say-${randomUUID()}`);
    await mkdir(dir, { recursive: true });
    try {
      const txt = join(dir, 'text.txt');
      const aiff = join(dir, 'voice.aiff');
      const mp3 = join(dir, 'voice.mp3');
      await writeFile(txt, text, 'utf8');
      const rate = String(Math.round(BASE_RATE * Math.min(2, Math.max(0.5, o.pace ?? 1))));
      await run(this.opts.sayPath ?? 'say', ['-v', voice, '-r', rate, '-o', aiff, '-f', txt], { timeout: 60_000 });
      await run(this.opts.ffmpegPath, ['-y', '-loglevel', 'error', '-i', aiff, '-codec:a', 'libmp3lame', '-b:a', '128k', mp3], { timeout: 60_000 });
      return await readFile(mp3);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
