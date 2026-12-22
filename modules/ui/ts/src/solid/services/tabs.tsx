/** @jsxImportSource solid-js */
import { createMemo, createUniqueId, For, Show, type JSX } from 'solid-js';
import { TabsMachine } from '../../services/machines/tabs.mts';
import { useKitClass } from './context.tsx';
import { bindKitMachine } from './machine.mts';
import { TabStrip } from './tab-strip.tsx';
import '../../services/kit-css/tabs.css';

export interface TabItem {
  id: string;
  label: JSX.Element;
  /** The panel content. A panel renders it when its tab opens. */
  content: () => JSX.Element;
  disabled?: boolean;
  /** A count after the label. Null draws a placeholder until the first answer. */
  count?: number | null | undefined;
}

export interface TabsProps {
  items: TabItem[];
  /** The name of the tab list for assistive technology. */
  label: string;
  /** The selected tab when the parent owns it. */
  value?: string;
  defaultValue?: string;
  onChange?: (id: string) => void;
  /** `pills` for two or three short views, `vertical` for settings. Default `line`. */
  variant?: 'line' | 'pills' | 'vertical' | undefined;
  /** An opened panel stays mounted and keeps its state. Default false: only the selected panel is mounted. */
  keepPanels?: boolean | undefined;
  class?: string;
}

/**
 * Tabs with automatic activation: the arrow keys, Home and End move the focus and select the tab.
 * Only the selected tab is in the Tab order (roving `tabindex`). A list wider than its box scrolls:
 * the root gets `data-overflow`, the hidden side fades and shows a scroll button.
 */
export function Tabs(props: TabsProps): JSX.Element {
  const k = useKitClass('tabs');
  const base = createUniqueId();
  const m = new TabsMachine(() => ({
    items: props.items,
    value: props.value,
    defaultValue: props.defaultValue,
    onChange: props.onChange,
    orientation: props.variant === 'vertical' ? 'vertical' : 'horizontal',
  }));
  const state = bindKitMachine(m);
  const selected = createMemo(() => {
    state();
    return m.selected();
  });
  return (
    <TabStrip machine={m} items={props.items} selected={selected()} label={props.label} base={base} variant={props.variant} class={props.class}>
      <For each={props.items}>
        {(item) => {
          const open = () => selected() === item.id;
          const opened = createMemo<boolean>((before) => before || open(), false);
          return (
            <div role="tabpanel" id={`${base}-panel-${item.id}`} aria-labelledby={`${base}-tab-${item.id}`} tabIndex={0} hidden={!open()} class={k('panel')}>
              <Show when={props.keepPanels ? opened() : open()}>{item.content()}</Show>
            </div>
          );
        }}
      </For>
    </TabStrip>
  );
}
