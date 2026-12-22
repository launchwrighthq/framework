// Segmented filter chips: two to four choices of one filter, one of them on. A grid filter of type
// `chips` draws them in the grid toolbar; a page draws them over a board.
import { cx, ToggleGroup } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import './css/chips.css';

export interface FilterChip {
  /** The filter value. `''` is the choice with no filter, such as "All". */
  value: string;
  label: string;
  /** The rows of the choice, shown after the label. */
  count?: number;
}

export interface FilterChipsProps {
  /** The name of the group for assistive technology. */
  label: string;
  options: readonly FilterChip[];
  value: string;
  onChange: (value: string) => void;
  className?: string;
}

/** The chips of one filter. The chip on is `aria-pressed`. */
export function FilterChips({ label, options, value, onChange, className }: FilterChipsProps): ReactNode {
  const items = options.map((option) => ({
    value: option.value,
    label:
      option.count === undefined ? (
        option.label
      ) : (
        <>
          {option.label}
          <span className="lw-console-chip-count">{new Intl.NumberFormat('en-US').format(option.count)}</span>
        </>
      ),
  }));
  return <ToggleGroup label={label} items={items} value={value} onChange={onChange} className={cx('lw-console-chips', className)} />;
}
