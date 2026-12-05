/** @jsxImportSource solid-js */
// The composed inputs of the Solid kit: Field, SearchableSelect, MultiSelect, ToggleGroup,
// RadioGroup, CodeInput and CopyButton.
import { createEffect, createSignal, createUniqueId, For, onCleanup, Show, type JSX } from 'solid-js';
import { filterOptions } from '../../services/kit-rules.mts';
import { cx, useKitClass } from './context.tsx';
import { Checkbox, type SelectOption } from './controls.tsx';
import { Popover } from './overlays.tsx';

/** The attributes that `Field` gives its control. Spread them on the input. */
export interface FieldControlProps {
  id: string;
  'aria-describedby': string | undefined;
  'aria-invalid': 'true' | undefined;
}

export interface FieldProps {
  label: JSX.Element;
  hint?: string;
  error?: string;
  id?: string;
  class?: string;
  /** Renders the control with the attributes that link it to the label, the hint and the error. */
  children: (control: FieldControlProps) => JSX.Element;
}

/** A label, a hint and an error around any control, for a control that is not an `Input`. */
export function Field(props: FieldProps): JSX.Element {
  const k = useKitClass('field');
  const id = props.id ?? createUniqueId();
  const describedBy = () => cx(props.hint && `${id}-hint`, props.error && `${id}-error`) || undefined;
  return (
    <div class={cx(k('root'), props.class)}>
      <label class={k('label')} for={id}>
        {props.label}
      </label>
      {props.children({ id, 'aria-describedby': describedBy(), 'aria-invalid': props.error ? 'true' : undefined })}
      <Show when={props.hint}>
        <p id={`${id}-hint`} class={k('hint')}>
          {props.hint}
        </p>
      </Show>
      <Show when={props.error}>
        <p id={`${id}-error`} class={k('error')} role="alert">
          {props.error}
        </p>
      </Show>
    </div>
  );
}

export interface SearchOption extends SelectOption {
  /** More words that find the option, for example a code. */
  keywords?: readonly string[];
}

export interface SearchableSelectProps {
  label: string;
  options: readonly SearchOption[];
  /** The chosen value, or null. */
  value: string | null;
  onChange: (value: string) => void;
  placeholder?: string;
  /** The text of an empty result. */
  emptyText?: string;
  id?: string;
  disabled?: boolean;
  class?: string;
}

/**
 * A combobox with a list box (WAI-ARIA combobox pattern): typing filters the options, the arrow
 * keys move the active option, Enter chooses it, and Escape closes the list. While the list is
 * closed, the field shows the label of the chosen option.
 */
export function SearchableSelect(props: SearchableSelectProps): JSX.Element {
  const k = useKitClass('combobox');
  const fieldId = props.id ?? createUniqueId();
  const listId = `${fieldId}-list`;
  const [open, setOpen] = createSignal(false);
  const [query, setQuery] = createSignal('');
  const [active, setActive] = createSignal(0);
  const chosen = () => props.options.find((o) => o.value === props.value);
  const shown = () => filterOptions(props.options, query());
  const enabled = () => shown().flatMap((o, i) => (o.disabled ? [] : [i]));

  const openList = (): void => {
    setOpen(true);
    setActive(enabled()[0] ?? 0);
  };
  const close = (): void => {
    setOpen(false);
    setQuery('');
  };
  const choose = (option: SearchOption | undefined): void => {
    if (option === undefined || option.disabled) return;
    props.onChange(option.value);
    close();
  };
  const step = (by: 1 | -1): void => {
    const list = enabled();
    if (list.length === 0) return;
    const at = list.indexOf(active());
    const next = at < 0 ? 0 : (at + by + list.length) % list.length;
    setActive(list[next] as number);
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open()) openList();
      else step(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Enter' && open()) {
      event.preventDefault();
      choose(shown()[active()]);
    } else if (event.key === 'Escape' && open()) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  };

  return (
    <div class={cx(k('root'), props.class)}>
      <label class={k('label')} for={fieldId}>
        {props.label}
      </label>
      <input
        id={fieldId}
        class={k('field')}
        role="combobox"
        aria-expanded={open() ? 'true' : 'false'}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open() && shown()[active()] ? `${fieldId}-option-${active()}` : undefined}
        autocomplete="off"
        disabled={props.disabled}
        placeholder={props.placeholder}
        value={open() ? query() : (chosen()?.label ?? '')}
        onInput={(event) => {
          const text = event.currentTarget.value;
          setQuery(text);
          setOpen(true);
          setActive(Math.max(0, filterOptions(props.options, text).findIndex((o) => !o.disabled)));
        }}
        onClick={() => (open() ? close() : openList())}
        onKeyDown={onKeyDown}
        onBlur={close}
      />
      <ul id={listId} role="listbox" aria-label={props.label} class={k('list')} hidden={!open()}>
        <For each={shown()}>
          {(option, i) => (
            <li
              id={`${fieldId}-option-${i()}`}
              role="option"
              aria-selected={option.value === props.value ? 'true' : 'false'}
              aria-disabled={option.disabled ? 'true' : undefined}
              class={k('option', i() === active() && 'active')}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(option)}
            >
              {option.label}
            </li>
          )}
        </For>
        <Show when={shown().length === 0}>
          <li class={k('empty')}>{props.emptyText ?? 'No match'}</li>
        </Show>
      </ul>
    </div>
  );
}

export interface MultiSelectProps {
  label: string;
  options: readonly SelectOption[];
  value: readonly string[];
  onChange: (value: string[]) => void;
  class?: string;
}

/** A filter of several values: a button that opens a list of check boxes. The button shows the count. */
export function MultiSelect(props: MultiSelectProps): JSX.Element {
  const k = useKitClass('multi-select');
  const flip = (option: string, on: boolean): void => {
    const next = new Set(props.value);
    if (on) next.add(option);
    else next.delete(option);
    props.onChange(props.options.map((o) => o.value).filter((v) => next.has(v)));
  };
  return (
    <Popover
      label={props.value.length > 0 ? `${props.label} (${props.value.length})` : props.label}
      title={props.label}
      class={cx(k('root'), props.class)}
      triggerClass={k('trigger')}
    >
      <ul class={k('list')} aria-label={props.label}>
        <For each={props.options}>
          {(option) => (
            <li class={k('option')}>
              <Checkbox
                label={option.label}
                checked={props.value.includes(option.value)}
                disabled={option.disabled}
                onChange={(event) => flip(option.value, event.currentTarget.checked)}
              />
            </li>
          )}
        </For>
      </ul>
    </Popover>
  );
}

export interface ChoiceItem {
  value: string;
  label: JSX.Element;
  disabled?: boolean;
}

export interface ToggleGroupProps {
  /** The name of the group for assistive technology. */
  label: string;
  items: readonly ChoiceItem[];
  value: string;
  onChange: (value: string) => void;
  class?: string;
}

/** A row of buttons of which one is pressed (`aria-pressed`), for a view or a period choice. */
export function ToggleGroup(props: ToggleGroupProps): JSX.Element {
  const k = useKitClass('toggle-group');
  return (
    <div role="group" aria-label={props.label} class={cx(k('root'), props.class)}>
      <For each={props.items}>
        {(item) => (
          <button
            type="button"
            class={k('item', item.value === props.value && 'on')}
            aria-pressed={item.value === props.value ? 'true' : 'false'}
            disabled={item.disabled}
            onClick={() => props.onChange(item.value)}
          >
            {item.label}
          </button>
        )}
      </For>
    </div>
  );
}

export interface RadioGroupProps {
  legend: JSX.Element;
  items: readonly ChoiceItem[];
  value: string;
  onChange: (value: string) => void;
  /** The `name` of the radios. Default: a unique id. */
  name?: string;
  class?: string;
}

/** Native radios in a `fieldset` with a `legend`, so the arrow keys and the form work as the browser defines. */
export function RadioGroup(props: RadioGroupProps): JSX.Element {
  const k = useKitClass('radio-group');
  const auto = createUniqueId();
  return (
    <fieldset class={cx(k('root'), props.class)}>
      <legend class={k('legend')}>{props.legend}</legend>
      <For each={props.items}>
        {(item) => (
          <label class={k('item')}>
            <input
              type="radio"
              class={k('input')}
              name={props.name ?? auto}
              value={item.value}
              checked={item.value === props.value}
              disabled={item.disabled}
              onChange={() => props.onChange(item.value)}
            />
            <span class={k('label')}>{item.label}</span>
          </label>
        )}
      </For>
    </fieldset>
  );
}

export interface CodeInputProps {
  label: JSX.Element;
  /** The count of digits. Default 6. */
  length?: number;
  value: string;
  onChange: (value: string) => void;
  /** Called once when the last digit is typed. */
  onComplete?: (value: string) => void;
  id?: string;
  class?: string;
}

/** A one-time code field: digits only, the length cap, and the browser's one-time-code fill. */
export function CodeInput(props: CodeInputProps): JSX.Element {
  const k = useKitClass('code-input');
  const id = props.id ?? createUniqueId();
  const size = () => props.length ?? 6;
  return (
    <div class={cx(k('root'), props.class)}>
      <label class={k('label')} for={id}>
        {props.label}
      </label>
      <input
        id={id}
        class={k('field')}
        inputmode="numeric"
        autocomplete="one-time-code"
        pattern={`[0-9]{${size()}}`}
        maxLength={size()}
        value={props.value}
        onInput={(event) => {
          const digits = event.currentTarget.value.replace(/\D/g, '').slice(0, size());
          event.currentTarget.value = digits;
          const was = props.value;
          props.onChange(digits);
          if (digits.length === size() && was.length !== size()) props.onComplete?.(digits);
        }}
      />
    </div>
  );
}

export interface CopyButtonProps {
  text: string;
  /** The button label. Default "Copy". */
  label?: string;
  /** The label for 2 s after a copy. Default "Copied". */
  copiedLabel?: string;
  /** Writes the text. Default: `navigator.clipboard.writeText`. */
  copy?: (text: string) => Promise<void>;
  /** Called when the copy fails, for example to push an error toast. */
  onError?: (error: unknown) => void;
  class?: string;
}

/** A button that copies a text and says so for 2 s. Its click does not reach the parent elements. */
export function CopyButton(props: CopyButtonProps): JSX.Element {
  const k = useKitClass('copy-button');
  const [copied, setCopied] = createSignal(false);
  createEffect(() => {
    if (!copied()) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    onCleanup(() => clearTimeout(timer));
  });
  const write = (value: string): Promise<void> => (props.copy ?? ((v: string) => navigator.clipboard.writeText(v)))(value);
  return (
    <button
      type="button"
      class={cx(k('root', copied() && 'copied'), props.class)}
      aria-live="polite"
      onClick={(event) => {
        // A copy never also acts on its parent, such as a table row that opens on click.
        event.stopPropagation();
        void write(props.text).then(
          () => setCopied(true),
          (error: unknown) => props.onError?.(error),
        );
      }}
    >
      {copied() ? (props.copiedLabel ?? 'Copied') : (props.label ?? 'Copy')}
    </button>
  );
}
