import type { ReactNode } from 'react';

export interface ChipGroupProps {
  label: string;
  items: ReadonlyArray<{ value: string; label: string }>;
  /** The values that are on. */
  value: readonly string[];
  onChange(value: string[]): void;
}

/** A row of chips that turn on and off. The last chip that is on stays on. */
export function ChipGroup({ label, items, value, onChange }: ChipGroupProps): ReactNode {
  const toggle = (item: string): void => {
    const on = value.includes(item);
    if (on && value.length === 1) return;
    onChange(on ? value.filter((v) => v !== item) : items.map((i) => i.value).filter((v) => v === item || value.includes(v)));
  };
  return (
    <div className="lab-chips" role="group" aria-label={label}>
      {items.map((item) => (
        <button key={item.value} type="button" className="lab-chip" aria-pressed={value.includes(item.value) ? 'true' : 'false'} onClick={() => toggle(item.value)}>
          {item.label}
        </button>
      ))}
    </div>
  );
}
