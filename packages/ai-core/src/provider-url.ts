/** Google's OpenAI-compatible endpoint for the Gemini API (free tier with an AI Studio key). */
export const DEFAULT_GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';
/** A stable Flash-Lite model that Google's pricing page lists on the free tier. */
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';
/** Ollama's OpenAI-compatible endpoint on this machine (free, no key). */
export const DEFAULT_OLLAMA_BASE_URL = 'http://localhost:11434/v1';
export const DEFAULT_OLLAMA_MODEL = 'llama3.2';
export const DEFAULT_ELEVENLABS_BASE_URL = 'https://api.elevenlabs.io/v1';

/**
 * A provider base URL from operator config: https, or plain http only on this machine (a local
 * OpenAI-compatible server such as Ollama). Anything else stops startup with a clear message, so
 * API keys are never sent in clear text over the network.
 */
export function providerBaseUrl(raw: string | undefined, fallback: string, name: string): string {
  const value = (raw ?? '').trim() || fallback;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} is not a valid URL`);
  }
  // host.docker.internal is this machine as seen from a container (a local model server on the host).
  const loopback = ['localhost', '127.0.0.1', '[::1]', 'host.docker.internal'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error(`${name} must use https (plain http is only allowed for localhost)`);
  }
  if (url.username || url.password || url.search || url.hash) throw new Error(`${name} must not contain credentials, a query or a fragment`);
  return url.toString().replace(/\/+$/, '');
}
