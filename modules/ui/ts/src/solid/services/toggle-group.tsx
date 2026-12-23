/** @jsxImportSource solid-js */
import { createSignal, For, onCleanup, onMount, Show, type JSX } from 'solid-js';
import { watchFold } from '../../services/fold-watch.mts';
import type { ChoiceItem } from './choice-item.mts';
import { cx, useKitClass } from './context.tsx';
import { Select, type SelectOption } from './select.tsx';
import { Tooltip, type TooltipTriggerProps } from './tooltip.tsx';
import '../../services/kit-css/toggle-group.css';

export interface ToggleItem extends ChoiceItem {
  /** Drawn in place of the label. The label then becomes the accessible name and the tooltip. */
  icon?: JSX.Element;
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
  class?: string;
}

/** The text of an item, for its accessible name and for the select. */
const nameOf = (item: ToggleItem): string => item.name ?? (typeof item.label === 'string' ? item.label : item.value);

function optionOf(item: ToggleItem): SelectOption {
  const option: SelectOption = { value: item.value, label: nameOf(item), icon: item.icon, disabled: Boolean(item.disabled || item.unavailable) };
  return item.unavailable ? { ...option, note: item.unavailable } : option;
}

function Item(props: { item: ToggleItem; on: boolean; onPick: () => void }): JSX.Element {
  const k = useKitClass('toggle-group');
  const drawn = (): boolean => props.item.icon !== undefined;
  const button = (trigger?: TooltipTriggerProps): JSX.Element => (
    <button
      type="button"
      {...trigger}
      class={k('item', props.on && 'on', drawn() && 'icon', props.item.unavailable && 'unavailable')}
      aria-pressed={props.on ? 'true' : 'false'}
      aria-label={drawn() ? nameOf(props.item) : undefined}
      aria-disabled={props.item.unavailable ? 'true' : undefined}
      disabled={props.item.disabled}
      onClick={() => {
        if (!props.item.unavailable) props.onPick();
      }}
    >
      {props.item.icon ?? props.item.label}
    </button>
  );
  const tip = (): string | undefined => props.item.unavailable || (drawn() ? nameOf(props.item) : undefined);
  return (
    <Show when={tip()} fallback={button()}>
      {(content) => <Tooltip content={content()}>{(trigger) => button(trigger)}</Tooltip>}
    </Show>
  );
}

function Row(props: ToggleGroupProps): JSX.Element {
  const k = useKitClass('toggle-group');
  const [folded, setFolded] = createSignal(false);
  const look = (): ToggleLook => props.look ?? 'bar';
  let root: HTMLDivElement | undefined;
  onMount(() => {
    if (props.fold && root) onCleanup(watchFold(root, setFolded));
  });
  return (
    <div
      ref={root}
      role={folded() ? undefined : 'group'}
      aria-label={folded() ? undefined : props.label}
      class={cx(k('root', !folded() && look() !== 'bar' && look(), !folded() && look() === 'segmented' && props.fullWidth && 'full', props.fold && 'fold'), props.class)}
    >
      <Show
        when={folded()}
        fallback={<For each={props.items}>{(item) => <Item item={item} on={item.value === props.value} onPick={() => props.onChange(item.value)} />}</For>}
      >
        <Select class={k('select')} label={props.label} labelHidden value={props.value} onChange={(event) => props.onChange(event.currentTarget.value)} options={props.items.map(optionOf)} />
      </Show>
    </div>
  );
}

/** A row of buttons of which one is pressed (`aria-pressed`), for a view or a period choice. */
export function ToggleGroup(props: ToggleGroupProps): JSX.Element {
  // Other items need another width, so a new set of items starts as a row and is measured again.
  const row = (): string => (props.fold ? `fold|${props.items.map((item) => `${item.value}:${nameOf(item)}`).join('|')}` : 'wrap');
  return (
    <Show when={row()} keyed>
      <Row {...props} />
    </Show>
  );
}
