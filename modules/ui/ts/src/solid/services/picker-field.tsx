/** @jsxImportSource solid-js */
import ChevronDown from 'lucide-solid/icons/chevron-down';
import { createUniqueId, type JSX, Show, splitProps } from 'solid-js';
import { useKitClass } from './context.tsx';
import { Field, type FieldExtras } from './field.tsx';
import '../../services/kit-css/picker-field.css';

export interface PickerFieldProps extends FieldExtras {
  label: JSX.Element;
  /** The picked value. Without one the field shows `placeholder`. */
  value?: JSX.Element;
  placeholder?: string | undefined;
  /** Before the value, such as an icon or a logo (`img`, 20 px). */
  icon?: JSX.Element;
  /** Opens the list that the value comes from, such as a `Sheet`. The caller owns it. */
  onOpen: () => void;
  /** True while that list is open. It sets `aria-expanded`. */
  open?: boolean | undefined;
  hint?: string | undefined;
  /** An error message. It takes the place of the hint and is announced. */
  error?: string | undefined;
  /** The height: 32, 36 (default) or 44 px. */
  size?: 'sm' | 'md' | 'lg' | undefined;
  disabled?: boolean | undefined;
  id?: string | undefined;
  class?: string | undefined;
}

/** A field that shows one picked value and opens the list of it: a button with the look of an input. */
export function PickerField(props: PickerFieldProps): JSX.Element {
  const k = useKitClass('picker-field');
  const [local, field] = splitProps(props, ['label', 'value', 'placeholder', 'icon', 'onOpen', 'open', 'size', 'disabled', 'id', 'class']);
  const id = local.id ?? createUniqueId();
  const empty = (): boolean => local.value === undefined || local.value === null || local.value === '';
  return (
    <Field {...field} id={id} label={<span id={`${id}-name`}>{local.label}</span>} class={local.class ?? ''}>
      {(control) => (
        <button
          type="button"
          id={control.id}
          class={k('root', local.size !== 'md' && local.size, field.error && 'invalid')}
          aria-labelledby={`${id}-name ${id}-value`}
          aria-describedby={control['aria-describedby']}
          aria-haspopup="dialog"
          aria-expanded={local.open}
          disabled={local.disabled}
          onClick={() => local.onOpen()}
        >
          <Show when={local.icon}>{(icon) => <span class={k('icon')}>{icon()}</span>}</Show>
          <span id={`${id}-value`} class={k('value', empty() && 'empty')}>
            {empty() ? local.placeholder : local.value}
          </span>
          <ChevronDown class={k('chevron')} aria-hidden="true" />
        </button>
      )}
    </Field>
  );
}
