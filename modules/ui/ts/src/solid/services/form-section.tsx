/** @jsxImportSource solid-js */
import { children, createUniqueId, type JSX, Show } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import { headingTag, type SectionHeadLevel } from '../../services/kit-rules.mts';
import { cx, useKitClass } from './context.tsx';
import { InfoTooltip } from './tooltip.tsx';
import '../../services/kit-css/form-section.css';

export interface FormSectionProps {
  title: JSX.Element;
  /** After the title. A string is the text of an (i) tooltip, and a node, such as a warning, shows as it is. */
  info?: JSX.Element;
  /** At the end of the head, such as a small button or a count. */
  action?: JSX.Element;
  /** `frame` (default) puts the title over a thin frame. `card` puts the title in the head of a card. */
  variant?: 'frame' | 'card' | undefined;
  /** One or two columns of fields. Two fall back to one when a column gets under 220 px. A child with `data-wide="true"` takes the row. Default 1. */
  columns?: 1 | 2 | undefined;
  /** The heading level of the title. Default 3. */
  level?: SectionHeadLevel | undefined;
  children?: JSX.Element;
  class?: string | undefined;
}

/** A group of related fields in a form, with a title. */
export function FormSection(props: FormSectionProps): JSX.Element {
  const k = useKitClass('form-section');
  const id = createUniqueId();
  const info = children(() => props.info);
  const tip = (): string | undefined => {
    const text = info();
    return typeof text === 'string' && text !== '' ? text : undefined;
  };
  return (
    <section aria-labelledby={`${id}-title`} class={cx(k('root', props.variant === 'card' && 'card'), props.class)}>
      <div class={k('head')}>
        <Dynamic component={headingTag(props.level ?? 3)} id={`${id}-title`} class={k('title')}>
          {props.title}
        </Dynamic>
        <Show when={tip()} fallback={info()}>
          {(text) => <InfoTooltip text={text()} />}
        </Show>
        <Show when={props.action}>
          <div class={k('action')}>{props.action}</div>
        </Show>
      </div>
      <div class={k('body')} data-columns={props.columns ?? 1}>
        {props.children}
      </div>
    </section>
  );
}
