/** @jsxImportSource react */
import { type ReactNode, useId, useRef } from 'react';
import { TabsMachine } from '../../services/machines/tabs.mts';
import { useKitClass } from './context.tsx';
import { useKitMachine } from './machine.mts';
import { TabStrip } from './tab-strip.tsx';
import '../../services/kit-css/tabs.css';

export interface TabItem {
  id: string;
  label: ReactNode;
  /** The panel content. A panel renders it when its tab opens. */
  content: () => ReactNode;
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
  className?: string;
}

/**
 * Tabs with automatic activation: the arrow keys, Home and End move the focus and select the tab.
 * Only the selected tab is in the Tab order (roving `tabindex`). A list wider than its box scrolls:
 * the root gets `data-overflow`, the hidden side fades and shows a scroll button.
 */
export function Tabs({ items, label, value, defaultValue, onChange, variant, keepPanels, className }: TabsProps): ReactNode {
  const k = useKitClass('tabs');
  const base = useId();
  const orientation = variant === 'vertical' ? 'vertical' : 'horizontal';
  const m = useKitMachine({ items, value, defaultValue, onChange, orientation } as const, (p) => new TabsMachine(p));
  const selected = m.selected();
  const opened = useRef(new Set<string>());
  opened.current.add(selected);
  return (
    <TabStrip machine={m} items={items} selected={selected} label={label} base={base} variant={variant} className={className}>
      {items.map((item) => (
        <div
          key={item.id}
          role="tabpanel"
          id={`${base}-panel-${item.id}`}
          aria-labelledby={`${base}-tab-${item.id}`}
          tabIndex={0}
          hidden={selected !== item.id}
          className={k('panel')}
        >
          {selected === item.id || (keepPanels && opened.current.has(item.id)) ? item.content() : null}
        </div>
      ))}
    </TabStrip>
  );
}
