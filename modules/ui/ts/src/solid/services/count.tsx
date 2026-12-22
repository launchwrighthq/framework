/** @jsxImportSource solid-js */
import { type JSX, Show } from 'solid-js';
import { formatCount } from '../../services/kit-rules.mts';
import { Badge } from './badge.tsx';
import { cx, useKitClass } from './context.tsx';
import { useLocale } from './facts.tsx';
import { Skeleton } from './skeleton.tsx';
import '../../services/kit-css/count.css';

export interface CountProps {
  /** Null draws a placeholder of the pill size until the first answer. Undefined draws nothing. */
  value: number | null | undefined;
  /** The unit for assistive technology: "projects" reads "1,284 projects". */
  label?: string;
  /** Default: the locale of the nearest `FactsProvider`, else `en-US`. */
  locale?: string;
  class?: string;
}

/** A number in a neutral pill, beside a title or on a tab. */
export function Count(props: CountProps): JSX.Element {
  const k = useKitClass('count');
  const pageLocale = useLocale();
  return (
    <Show when={props.value !== undefined}>
      <Show when={props.value !== null} fallback={<Skeleton class={cx(k('root', 'loading'), props.class)} />}>
        <Badge class={cx(k('root'), props.class)}>
          {formatCount(props.value as number, props.locale ?? pageLocale)}
          <Show when={props.label}>
            <span class={k('label')}> {props.label}</span>
          </Show>
        </Badge>
      </Show>
    </Show>
  );
}
