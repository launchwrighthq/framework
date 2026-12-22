/** @jsxImportSource react */
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { watchFold } from '../../services/fold-watch.mts';
import type { ChoiceItem } from './choice-item.mts';
import { cx, useKitClass } from './context.tsx';
import { Select, type SelectOption } from './select.tsx';
import { Tooltip, type TooltipTriggerProps } from './tooltip.tsx';
import '../../services/kit-css/toggle-group.css';

export interface ToggleItem extends ChoiceItem {
  /** Drawn in place of the label. The label then becomes the accessible name and the tooltip. */
  icon?: ReactNode;
  /** The words of an item whose label is not text. */
  name?: string;
  /** Why the item cannot be chosen now. The item keeps its place, and the reason is its tooltip. */
  unavailable?: string | undefined;
}

/**
 * `bar`: 32 px, for a filter bar. `field`: 36 px, as tall as an input. `compact`: 28 px items in one
 * frame, for icons. `segmented`: items of one width on a 36 px track, for two to five views.
 */
export type ToggleLook = 'bar' | 'field' | 'compact' | 'segmented';

export interface ToggleGroupProps {
  /** The name of the group for assistive technology. */
  label: string;
  items: readonly ToggleItem[];
  value: string;
  onChange: (value: string) => void;
  /** Default `bar`. */
  look?: ToggleLook;
  /** Shows one select in place of the row when the row does not fit. Without it the items wrap. */
  fold?: boolean;
  /** Gives the `segmented` look the full width of its place. */
  fullWidth?: boolean | undefined;
  className?: string;
}

/** The text of an item, for its accessible name and for the select. */
const nameOf = (item: ToggleItem): string => item.name ?? (typeof item.label === 'string' ? item.label : item.value);

function optionOf(item: ToggleItem): SelectOption {
  const option: SelectOption = { value: item.value, label: nameOf(item), icon: item.icon, disabled: Boolean(item.disabled || item.unavailable) };
  return item.unavailable ? { ...option, note: item.unavailable } : option;
}

function Item({ item, on, onPick }: { item: ToggleItem; on: boolean; onPick: () => void }): ReactNode {
  const k = useKitClass('toggle-group');
  const drawn = item.icon !== undefined;
  const button = (trigger?: TooltipTriggerProps): ReactNode => (
    <button
      type="button"
      {...trigger}
      className={k('item', on && 'on', drawn && 'icon', item.unavailable && 'unavailable')}
      aria-pressed={on ? 'true' : 'false'}
      aria-label={drawn ? nameOf(item) : undefined}
      aria-disabled={item.unavailable ? 'true' : undefined}
      disabled={item.disabled}
      onClick={item.unavailable ? undefined : onPick}
    >
      {item.icon ?? item.label}
    </button>
  );
  const tip = item.unavailable || (drawn ? nameOf(item) : undefined);
  return tip ? <Tooltip content={tip}>{button}</Tooltip> : button();
}

/** The root of the group, and true while the row does not fit its place. */
function useFold(fold: boolean) {
  const root = useRef<HTMLDivElement>(null);
  const [folded, setFolded] = useState(false);
  useLayoutEffect(() => {
    if (!fold || !root.current) return undefined;
    const stop = watchFold(root.current, setFolded);
    return () => {
      stop();
      setFolded(false);
    };
  }, [fold]);
  return { root, folded: fold && folded };
}

function Row({ label, items, value, onChange, look = 'bar', fold = false, fullWidth = false, className }: ToggleGroupProps): ReactNode {
  const k = useKitClass('toggle-group');
  const { root, folded } = useFold(fold);
  if (!folded) {
    return (
      <div ref={root} role="group" aria-label={label} className={cx(k('root', look !== 'bar' && look, look === 'segmented' && fullWidth && 'full', fold && 'fold'), className)}>
        {items.map((item) => (
          <Item key={item.value} item={item} on={item.value === value} onPick={() => onChange(item.value)} />
        ))}
      </div>
    );
  }
  return (
    <div ref={root} className={cx(k('root', 'fold'), className)}>
      <Select className={k('select')} label={label} labelHidden value={value} onChange={(event) => onChange(event.target.value)} options={items.map(optionOf)} />
    </div>
  );
}

/** A row of buttons of which one is pressed (`aria-pressed`), for a view or a period choice. */
export function ToggleGroup(props: ToggleGroupProps): ReactNode {
  // Other items need another width, so a new set of items starts as a row and is measured again.
  const row = props.fold ? props.items.map((item) => `${item.value}:${nameOf(item)}`).join('|') : '';
  return <Row key={row} {...props} />;
}
