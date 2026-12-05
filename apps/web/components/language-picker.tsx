'use client';
import { LANGUAGES, languageName, type Language } from '@avs/shared-types';

/** Chosen languages as removable chips, plus a list of every supported language to add one. */
export function LanguagePicker({ value, onChange, label = 'Languages' }: { value: Language[]; onChange: (v: Language[]) => void; label?: string }) {
  const add = (raw: string) => {
    const code = LANGUAGES.find((l) => l.code === raw)?.code;
    if (code && !value.includes(code)) onChange([...value, code]);
  };
  return (
    <fieldset>
      <legend className="label">{label}</legend>
      <div className="flex flex-wrap items-center gap-1.5">
        {value.map((code) => (
          <span key={code} className="inline-flex items-center gap-1 rounded-full bg-brand px-3 py-1.5 text-sm text-white">
            {languageName(code)}
            <button
              type="button"
              aria-label={`Remove ${languageName(code)}`}
              onClick={() => onChange(value.filter((x) => x !== code))}
              className="rounded-full px-1 leading-none hover:bg-white/20"
            >
              ×
            </button>
          </span>
        ))}
        <select aria-label="Add a language" className="input w-auto py-1.5 text-sm" value="" onChange={(e) => add(e.target.value)}>
          <option value="">+ Add a language</option>
          {LANGUAGES.filter((l) => !value.includes(l.code)).map((l) => (
            <option key={l.code} value={l.code}>
              {l.name}
            </option>
          ))}
        </select>
      </div>
      {value.length === 0 && <p className="mt-1 text-xs text-rose-700">Pick at least one language.</p>}
    </fieldset>
  );
}
