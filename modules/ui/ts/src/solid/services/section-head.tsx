/** @jsxImportSource solid-js */
import { Show, type JSX } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import { headingTag, type SectionHeadLevel } from '../../services/kit-rules.mts';
import { cx, useKitClass } from './context.tsx';
import { InfoTooltip } from './overlays.tsx';
import '../../services/kit-css/section-head.css';

export interface SectionHeadProps {
  title: JSX.Element;
  /** 1 gives an `h1` (28 px, a page), 2 an `h2` (20 px, a card), 3 an `h3` (16 px, a widget or a form section). Default 2. */
  level?: SectionHeadLevel | undefined;
  /** One muted line under the title. */
  description?: JSX.Element;
  /** The text of an (i) tooltip after the title. */
  hint?: string | undefined;
  /** A badge after the title. */
  status?: JSX.Element;
  /** Buttons at the right end, centred on the title line. */
  actions?: JSX.Element;
  /** The id of the heading, for the `aria-labelledby` of the section that the head opens. */
  titleId?: string | undefined;
  /** Extra classes of the parts, after the kit classes. */
  classes?: { title?: string; description?: string; actions?: string };
  class?: string;
}

/**
 * The head of a page, a card or a widget. The title line and the actions share the first grid
 * row, so the actions centre on the title line and not on the title and the description together.
 */
export function SectionHead(props: SectionHeadProps): JSX.Element {
  const k = useKitClass('section-head');
  const tag = (): 'h1' | 'h2' | 'h3' => headingTag(props.level);
  return (
    <div class={cx(k('root'), props.class)}>
      <div class={k('layout')}>
        <div class={k('line')}>
          <Dynamic component={tag()} id={props.titleId} class={cx(k('title', tag()), props.classes?.title)}>
            {props.title}
          </Dynamic>
          <Show when={props.hint}>{(hint) => <InfoTooltip text={hint()} />}</Show>
          <Show when={props.status}>
            <span class={k('status')}>{props.status}</span>
          </Show>
        </div>
        <Show when={props.description}>
          <div class={cx(k('description'), props.classes?.description)}>{props.description}</div>
        </Show>
        <Show when={props.actions}>
          <div class={cx(k('actions'), props.classes?.actions)}>{props.actions}</div>
        </Show>
      </div>
    </div>
  );
}
