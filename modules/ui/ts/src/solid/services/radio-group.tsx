/** @jsxImportSource solid-js */
import CircleExclamationPoint from 'lucide-solid/icons/circle-exclamation-point';
import { createUniqueId, For, type JSX, Show } from 'solid-js';
import type { ChoiceItem } from './choice-item.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/radio-group.css';

export interface RadioItem extends ChoiceItem {
  /** A muted line under the label. */
  hint?: JSX.Element;
}

export interface RadioGroupProps {
  legend: JSX.Element;
  items: readonly RadioItem[];
  value: string;
  onChange: (value: string) => void;
  /** The `name` of the radios. Default: a unique id. */
  name?: string;
  /** `horizontal` puts the choices in one row that wraps. Default `vertical`. */
  orientation?: 'vertical' | 'horizontal' | undefined;
  /** An error message. It marks the group invalid and is announced. */
  error?: string | undefined;
  /** Marks the group invalid without a message. */
  invalid?: boolean | undefined;
  /** Turns every choice off. */
  disabled?: boolean | undefined;
  class?: string;
}

/** Native radios in a `fieldset` with a `legend`, so the arrow keys and the form work as the browser defines. */
export function RadioGroup(props: RadioGroupProps): JSX.Element {
  const k = useKitClass('radio-group');
  const auto = createUniqueId();
  const bad = () => Boolean(props.error) || props.invalid === true;
  return (
    <fieldset
      class={cx(k('root', props.orientation === 'horizontal' && 'horizontal'), props.class)}
      role={bad() ? 'radiogroup' : undefined}
      aria-invalid={bad() ? 'true' : undefined}
      aria-describedby={props.error ? `${auto}-error` : undefined}
      disabled={props.disabled}
    >
      <legend class={k('legend')}>{props.legend}</legend>
      <For each={props.items}>
        {(item, index) => (
          <label class={k('item')}>
            <input
              type="radio"
              class={k('input')}
              name={props.name ?? auto}
              value={item.value}
              checked={item.value === props.value}
              disabled={item.disabled}
              aria-labelledby={item.hint ? `${auto}-${index()}-label` : undefined}
              aria-describedby={item.hint ? `${auto}-${index()}-hint` : undefined}
              onChange={() => props.onChange(item.value)}
            />
            <span id={item.hint ? `${auto}-${index()}-label` : undefined} class={k('label')}>
              {item.label}
            </span>
            <Show when={item.hint}>
              <span id={`${auto}-${index()}-hint`} class={k('hint')}>
                {item.hint}
              </span>
            </Show>
          </label>
        )}
      </For>
      <Show when={props.error}>
        <p id={`${auto}-error`} class={k('error')} role="alert">
          <CircleExclamationPoint aria-hidden="true" />
          <span>{props.error}</span>
        </p>
      </Show>
    </fieldset>
  );
}
