import type { RulesLayer } from './api';
import { formatRuleValue, RULE_FIELD_LABELS } from './format';

/** Compact read-only list of the fields a layer sets. */
export function RulesSummary({ rules }: { rules: RulesLayer }) {
  const rows = Object.entries(rules).flatMap(([section, fields]) =>
    Object.entries(fields as Record<string, unknown>).map(
      ([k, v]) => [`${section}.${k}`, v] as const,
    ),
  );
  if (!rows.length)
    return <p className="text-sm text-zinc-500">Sets nothing; inherits everything.</p>;
  return (
    <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[14rem_1fr]">
      {rows.map(([path, v]) => (
        <div key={path} className="contents">
          <dt className="text-zinc-500">{RULE_FIELD_LABELS[path] ?? path}</dt>
          <dd className="break-words">{formatRuleValue(v)}</dd>
        </div>
      ))}
    </dl>
  );
}
