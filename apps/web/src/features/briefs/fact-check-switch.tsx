'use client';

/** The plain words shown next to the fact-check switch, on New video and on the video page. */
export const FACT_CHECK_HELP = {
  on: 'Facts are looked up in real sources and each one must be backed before the script is written.',
  off: 'The AI writes only well-known facts, carefully worded, without looking them up. Faster; check anything important yourself.',
};

export function FactCheckSwitch({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input
        type="checkbox"
        className="mt-1"
        checked={checked}
        disabled={disabled}
        onChange={(e) => {
          onChange(e.target.checked);
        }}
      />
      <span>
        <span className="font-medium">Check facts against sources</span>
        <span className="block text-xs text-zinc-500">
          {checked ? FACT_CHECK_HELP.on : FACT_CHECK_HELP.off}
        </span>
      </span>
    </label>
  );
}
