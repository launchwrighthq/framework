/** @jsxImportSource solid-js */
import ChevronDown from 'lucide-solid/icons/chevron-down';
import { createSignal, createUniqueId, For, Show, splitProps, type JSX } from 'solid-js';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/controls.css';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant | undefined;
  size?: ButtonSize;
  /** Marks the button busy (`aria-busy`) and blocks clicks. */
  loading?: boolean | undefined;
  /** A leading icon, such as `<Plus />` of `lucide-solid` on a create action. */
  icon?: JSX.Element;
}

export function Button(props: ButtonProps): JSX.Element {
  const k = useKitClass('button');
  const [local, rest] = splitProps(props, ['variant', 'size', 'loading', 'icon', 'class', 'type', 'disabled', 'children']);
  return (
    <button
      {...rest}
      type={local.type ?? 'button'}
      class={cx(k('root', local.variant ?? 'primary', local.size ?? 'md'), local.class)}
      disabled={local.disabled || local.loading}
      aria-busy={local.loading ? 'true' : undefined}
    >
      {local.icon}
      {local.children}
    </button>
  );
}

export interface InputProps extends JSX.InputHTMLAttributes<HTMLInputElement> {
  label: JSX.Element;
  hint?: string | undefined;
  /** An error message. It sets `aria-invalid` and is announced. */
  error?: string | undefined | undefined;
}

export function Input(props: InputProps): JSX.Element {
  const k = useKitClass('input');
  const [local, rest] = splitProps(props, ['label', 'hint', 'error', 'id', 'class']);
  const id = local.id ?? createUniqueId();
  const describedBy = () => cx(local.hint && `${id}-hint`, local.error && `${id}-error`) || undefined;
  return (
    <div class={cx(k('root'), local.class)}>
      <label class={k('label')} for={id}>
        {local.label}
      </label>
      <input {...rest} id={id} class={k('field')} aria-invalid={local.error ? 'true' : undefined} aria-describedby={describedBy()} />
      <Show when={local.hint}>
        <p id={`${id}-hint`} class={k('hint')}>
          {local.hint}
        </p>
      </Show>
      <Show when={local.error}>
        <p id={`${id}-error`} class={k('error')} role="alert">
          {local.error}
        </p>
      </Show>
    </div>
  );
}

export interface TextareaProps extends JSX.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: JSX.Element;
  hint?: string | undefined;
  /** An error message. It sets `aria-invalid` and is announced. */
  error?: string | undefined;
}

export function Textarea(props: TextareaProps): JSX.Element {
  const k = useKitClass('textarea');
  const [local, rest] = splitProps(props, ['label', 'hint', 'error', 'id', 'class']);
  const id = local.id ?? createUniqueId();
  const describedBy = () => cx(local.hint && `${id}-hint`, local.error && `${id}-error`) || undefined;
  return (
    <div class={cx(k('root'), local.class)}>
      <label class={k('label')} for={id}>
        {local.label}
      </label>
      <textarea {...rest} id={id} class={k('field')} aria-invalid={local.error ? 'true' : undefined} aria-describedby={describedBy()} />
      <Show when={local.hint}>
        <p id={`${id}-hint`} class={k('hint')}>
          {local.hint}
        </p>
      </Show>
      <Show when={local.error}>
        <p id={`${id}-error`} class={k('error')} role="alert">
          {local.error}
        </p>
      </Show>
    </div>
  );
}

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends JSX.SelectHTMLAttributes<HTMLSelectElement> {
  label: JSX.Element;
  options: SelectOption[];
  /** A first, disabled option shown while nothing is chosen. */
  placeholder?: string;
  /** An error message. It sets `aria-invalid` and is announced. */
  error?: string | undefined;
}

export function Select(props: SelectProps): JSX.Element {
  const k = useKitClass('select');
  const [local, rest] = splitProps(props, ['label', 'options', 'placeholder', 'error', 'id', 'class']);
  const id = local.id ?? createUniqueId();
  return (
    <div class={cx(k('root'), local.class)}>
      <label class={k('label')} for={id}>
        {local.label}
      </label>
      <span class={k('control')}>
        <select {...rest} id={id} class={k('field')} aria-invalid={local.error ? 'true' : undefined} aria-describedby={local.error ? `${id}-error` : undefined}>
          <Show when={local.placeholder}>
            <option value="" disabled>
              {local.placeholder}
            </option>
          </Show>
          <For each={local.options}>
            {(option) => (
              <option value={option.value} disabled={option.disabled}>
                {option.label}
              </option>
            )}
          </For>
        </select>
        <Show when={!rest.multiple && !rest.size}>
          <ChevronDown class={k('chevron')} aria-hidden="true" />
        </Show>
      </span>
      <Show when={local.error}>
        <p id={`${id}-error`} class={k('error')} role="alert">
          {local.error}
        </p>
      </Show>
    </div>
  );
}

export interface CheckboxProps extends Omit<JSX.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: JSX.Element;
}

export function Checkbox(props: CheckboxProps): JSX.Element {
  const k = useKitClass('checkbox');
  const [local, rest] = splitProps(props, ['label', 'class']);
  return (
    <label class={cx(k('root'), local.class)}>
      <input {...rest} type="checkbox" class={k('box')} />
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
  id?: string;
  class?: string;
}

/** A switch (`role="switch"`): a button, so Space and Enter flip it. */
export function Toggle(props: ToggleProps): JSX.Element {
  const k = useKitClass('toggle');
  const [own, setOwn] = createSignal(props.defaultChecked ?? false);
  const checked = () => props.checked ?? own();
  const flip = () => {
    const next = !checked();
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
