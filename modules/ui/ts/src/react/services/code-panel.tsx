/** @jsxImportSource react */
import { type ReactNode, useId } from 'react';
import { TabsMachine } from '../../services/machines/tabs.mts';
import { cx, useKitClass } from './context.tsx';
import { CopyButton } from './copy-button.tsx';
import { useKitMachine } from './machine.mts';
import { TabStrip } from './tab-strip.tsx';
import '../../services/kit-css/code-panel.css';

/** One text of a `CodePanel` with tabs, for example one language. */
export interface CodeTab {
  id: string;
  label: string;
  code: string;
}

export interface CodePanelProps {
  /** The text of a panel without tabs. */
  code?: string | undefined;
  /** The name of the block, for example `curl` or `JSON`. With tabs only assistive technology reads it. */
  label: string;
  /** The same request in several languages. The copy button takes the open tab. */
  tabs?: readonly CodeTab[] | undefined;
  /** The tab that opens first. Default: the first one. */
  defaultTab?: string | undefined;
  copyLabel?: string;
  copiedLabel?: string;
  className?: string;
}

function CodeTabs({ tabs, label, defaultTab, copyLabel, copiedLabel, className }: CodePanelProps & { tabs: readonly CodeTab[] }): ReactNode {
  const k = useKitClass('code-panel');
  const base = useId();
  const m = useKitMachine({ items: tabs, defaultValue: defaultTab }, (p) => new TabsMachine(p));
  // The open tab can leave the list: the first one takes its place.
  const open = tabs.find((tab) => tab.id === m.selected()) ?? tabs[0];
  return (
    <figure className={cx(k('root'), className)} aria-label={label}>
      <div className={k('header')}>
        <TabStrip machine={m} items={tabs} selected={open?.id ?? ''} label={label} base={base} />
        <CopyButton text={open?.code ?? ''} label={copyLabel} copiedLabel={copiedLabel} />
      </div>
      {tabs.map((tab) => (
        <pre
          key={tab.id}
          role="tabpanel"
          id={`${base}-panel-${tab.id}`}
          aria-labelledby={`${base}-tab-${tab.id}`}
          tabIndex={0}
          hidden={tab !== open}
          className={k('code')}
        >
          <code>{tab.code}</code>
        </pre>
      ))}
    </figure>
  );
}

/** A block of code with its name or its tabs, and a copy button. */
export function CodePanel(props: CodePanelProps): ReactNode {
  const k = useKitClass('code-panel');
  const id = useId();
  const { tabs, label, copyLabel, copiedLabel, className } = props;
  if (tabs?.length) return <CodeTabs {...props} tabs={tabs} />;
  const code = props.code ?? '';
  return (
    <figure className={cx(k('root'), className)} aria-labelledby={`${id}-label`}>
      <figcaption className={k('header')}>
        <span id={`${id}-label`} className={k('label')}>
          {label}
        </span>
        <CopyButton text={code} label={copyLabel} copiedLabel={copiedLabel} />
      </figcaption>
      <pre className={k('code')}>
        <code>{code}</code>
      </pre>
    </figure>
  );
}
