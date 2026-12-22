/** @jsxImportSource solid-js */
import { createUniqueId, For, Show, type JSX } from 'solid-js';
import { TabsMachine } from '../../services/machines/tabs.mts';
import { cx, useKitClass } from './context.tsx';
import { CopyButton } from './copy-button.tsx';
import { bindKitMachine } from './machine.mts';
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
  class?: string;
}

function CodeTabs(props: CodePanelProps & { tabs: readonly CodeTab[] }): JSX.Element {
  const k = useKitClass('code-panel');
  const base = createUniqueId();
  const m = new TabsMachine(() => ({ items: props.tabs, defaultValue: props.defaultTab }));
  const state = bindKitMachine(m);
  // The open tab can leave the list: the first one takes its place.
  const open = (): CodeTab | undefined => {
    state();
    return props.tabs.find((tab) => tab.id === m.selected()) ?? props.tabs[0];
  };
  return (
    <figure class={cx(k('root'), props.class)} aria-label={props.label}>
      <div class={k('header')}>
        <TabStrip machine={m} items={props.tabs} selected={open()?.id ?? ''} label={props.label} base={base} />
        <CopyButton text={open()?.code ?? ''} label={props.copyLabel} copiedLabel={props.copiedLabel} />
      </div>
      <For each={props.tabs}>
        {(tab) => (
          <pre role="tabpanel" id={`${base}-panel-${tab.id}`} aria-labelledby={`${base}-tab-${tab.id}`} tabIndex={0} hidden={tab !== open()} class={k('code')}>
            <code>{tab.code}</code>
          </pre>
        )}
      </For>
    </figure>
  );
}

/** A block of code with its name or its tabs, and a copy button. */
export function CodePanel(props: CodePanelProps): JSX.Element {
  const k = useKitClass('code-panel');
  const id = createUniqueId();
  return (
    <Show
      when={props.tabs?.length ? props.tabs : undefined}
      fallback={
        <figure class={cx(k('root'), props.class)} aria-labelledby={`${id}-label`}>
          <figcaption class={k('header')}>
            <span id={`${id}-label`} class={k('label')}>
              {props.label}
            </span>
            <CopyButton text={props.code ?? ''} label={props.copyLabel} copiedLabel={props.copiedLabel} />
          </figcaption>
          <pre class={k('code')}>
            <code>{props.code ?? ''}</code>
          </pre>
        </figure>
      }
    >
      {(tabs) => <CodeTabs {...props} tabs={tabs()} />}
    </Show>
  );
}
