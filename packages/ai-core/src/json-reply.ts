/**
 * Reads a model's JSON reply. Some OpenAI-compatible APIs ignore JSON mode and wrap the
 * object in a ```json fence or leave a trailing comma (`[1, 2,]`), and open models such as Gemma
 * write their reasoning in <thought> tags first. Those are repaired;
 * anything else is still an error (the reply is never guessed at).
 */
export function parseJsonReply<T>(content: string | null | undefined): T {
  const text = (content ?? '').replace(/<(thought|think|thinking)>[\s\S]*?<\/\1>/gi, '').trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
  const body = fenced ? fenced[1]! : text || '{}';
  try {
    return JSON.parse(body) as T;
  } catch (first) {
    try {
      return JSON.parse(withoutTrailingCommas(body)) as T;
    } catch {
      throw first;
    }
  }
}

/** Drops commas that stand right before `}` or `]`, leaving string contents untouched. */
function withoutTrailingCommas(json: string): string {
  let out = '';
  let inString = false;
  for (let i = 0; i < json.length; i++) {
    const ch = json[i]!;
    if (inString) {
      out += ch;
      if (ch === '\\') out += json[++i] ?? '';
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    if (ch === ',' && /^\s*[}\]]/.test(json.slice(i + 1))) continue;
    out += ch;
  }
  return out;
}
