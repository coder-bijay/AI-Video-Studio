/**
 * Reads a model's JSON reply. Some OpenAI-compatible APIs ignore JSON mode and wrap the
 * object in a ```json fence, so that fence is removed first. Anything else is an error.
 */
export function parseJsonReply<T>(content: string | null | undefined): T {
  const text = (content ?? '').trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
  return JSON.parse(fenced ? fenced[1]! : text || '{}') as T;
}
