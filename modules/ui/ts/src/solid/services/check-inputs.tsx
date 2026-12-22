/** @jsxImportSource solid-js */
import { createSignal, splitProps, type JSX } from 'solid-js';
import { cx, useKitClass, useKitPlatform } from './context.tsx';
import '../../services/kit-css/check-inputs.css';

export interface CheckboxProps extends Omit<JSX.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: JSX.Element;
  /** Draws the mixed state of a parent whose children are not all on. The value of the box stays `checked`. */
  indeterminate?: boolean | undefined;
  /** Marks the box invalid (`aria-invalid`). */
  invalid?: boolean | undefined;
}

export function Checkbox(props: CheckboxProps): JSX.Element {
  const k = useKitClass('checkbox');
  const [local, rest] = splitProps(props, ['label', 'indeterminate', 'invalid', 'class']);
  return (
    <label class={cx(k('root'), local.class)}>
      <input {...rest} {...(local.invalid ? { 'aria-invalid': 'true' as const } : {})} {...{ 'prop:indeterminate': local.indeterminate === true }} type="checkbox" class={k('box')} />
      <span class={k('label')}>{local.label}</span>
    </label>
  );
}

export interface ToggleProps {
  label: JSX.Element;
  /** The state when the parent owns it. Leave it out to let the toggle keep its own state. */
  checked?: boolean;
  defaultChecked?: boolean;
  onChange?: (checked: boolean) => void;
  disabled?: boolean;
  /** Marks the switch invalid (`aria-invalid`). */
  invalid?: boolean | undefined;
  /** Fires the `selection` haptic of the host on a change. It needs a `KitProvider` with `platform`. */
  haptic?: boolean | undefined;
  id?: string;
  class?: string;
}

/** A switch (`role="switch"`): a button, so Space and Enter flip it. */
export function Toggle(props: ToggleProps): JSX.Element {
  const k = useKitClass('toggle');
  const platform = useKitPlatform();
  const [own, setOwn] = createSignal(props.defaultChecked ?? false);
  const checked = () => props.checked ?? own();
  const flip = () => {
    const next = !checked();
    if (props.haptic) platform?.haptic('selection');
    setOwn(next);
    props.onChange?.(next);
  };
  return (
    <button
      type="button"
      role="switch"
      id={props.id}
      class={cx(k('root'), props.class)}
      aria-checked={checked() ? 'true' : 'false'}
      aria-invalid={props.invalid ? 'true' : undefined}
      disabled={props.disabled}
      onClick={flip}
    >
      <span class={k('track')} aria-hidden="true">
        <span class={k('thumb')} />
      </span>
      <span class={k('label')}>{props.label}</span>
    </button>
  );
}
