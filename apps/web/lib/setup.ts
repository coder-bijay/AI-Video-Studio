'use client';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';

/** Non-secret view of which server features are switched on (`GET /settings/global`). */
export interface GlobalSettings {
  policyVersion: string;
  output: Record<string, unknown>;
  providers: {
    text: { name: string; model: string };
    voice: { configured: boolean; name?: string | null };
    image: { configured: boolean };
    /** Older servers leave these out. */
    search?: { name: string };
    storage?: { configured: boolean };
  };
}

export function useGlobalSettings() {
  return useQuery({ queryKey: ['global'], queryFn: () => api.get<GlobalSettings>('/settings/global'), staleTime: 60_000 });
}

export interface SetupGap {
  key: 'text' | 'search' | 'voice' | 'storage';
  title: string;
  effect: string;
  fix: string;
}

/** What is missing on the server, written for the person using the studio. */
export function setupGaps(g: GlobalSettings | undefined): SetupGap[] {
  if (!g) return [];
  const gaps: SetupGap[] = [];
  if (g.providers.text.name === 'mock')
    gaps.push({
      key: 'text',
      title: 'Demo mode: no AI key',
      effect: 'Facts are placeholders and scripts are simple templates.',
      fix: 'Add a free GEMINI_API_KEY on the server, then use Re-create.',
    });
  if (g.providers.search?.name === 'none')
    gaps.push({
      key: 'search',
      title: 'Automatic source search is off',
      effect: 'The fact-check cannot look anything up, so paste a link for each fact yourself.',
      fix: 'Set WIKIPEDIA_USER_AGENT on the server to turn on Wikipedia search.',
    });
  if (!g.providers.voice.configured)
    gaps.push({
      key: 'voice',
      title: 'No voice-over',
      effect: 'Videos are rendered silent.',
      fix: 'Add ELEVENLABS_API_KEY on the server (or VOICE_PROVIDER=macos when running on a Mac).',
    });
  if (g.providers.storage && !g.providers.storage.configured)
    gaps.push({
      key: 'storage',
      title: 'No file storage',
      effect: 'Photos, clips and finished videos cannot be saved.',
      fix: 'Add the S3_* storage settings (Cloudflare R2 or Backblaze B2) on the server.',
    });
  return gaps;
}
