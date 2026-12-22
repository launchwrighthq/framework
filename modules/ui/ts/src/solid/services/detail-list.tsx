/** @jsxImportSource solid-js */
import { For, type JSX } from 'solid-js';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/detail-list.css';

/** One row of a `DetailList`. */
export interface DetailItem {
  label: string;
  /** Null, undefined and an empty text show `emptyText`. */
  value: JSX.Element;
}

export interface DetailListProps {
  items: readonly DetailItem[];
  /** The text of a row without a value. Default `Not set`. */
  emptyText?: string | undefined;
  class?: string | undefined;
}

/** Label and value rows of one record. */
export function DetailList(props: DetailListProps): JSX.Element {
  const k = useKitClass('detail-list');
  return (
    <dl class={cx(k('root'), props.class)}>
      <For each={props.items}>
        {(item) => {
          const value = item.value;
          const empty = value === null || value === undefined || value === '';
          return (
            <div class={k('row')}>
              <dt class={k('label')}>{item.label}</dt>
              <dd class={k('value', empty && 'empty')}>{empty ? (props.emptyText ?? 'Not set') : value}</dd>
            </div>
          );
        }}
      </For>
    </dl>
  );
}
