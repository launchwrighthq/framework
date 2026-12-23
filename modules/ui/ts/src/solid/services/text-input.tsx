/** @jsxImportSource solid-js */
import X from 'lucide-solid/icons/x';
import { type Accessor, createEffect, createSignal, createUniqueId, type JSX, on, onCleanup, Show, splitProps } from 'solid-js';
import { GROW_MAX_ROWS, growField, type GrowRows, watchGrow } from '../../services/auto-grow.mts';
import { clearField } from '../../services/clear-field.mts';
import { useKitClass, useKitText } from './context.tsx';
import { fieldControl, type FieldCount, type FieldExtras, FieldFrame } from './field.tsx';
import '../../services/kit-css/text-input.css';

/** The height of a text field: 32, 36 or 44 px. */
export type TextInputSize = 'sm' | 'md' | 'lg';

interface TextFieldProps extends FieldExtras {
  label: JSX.Element;
  hint?: string | undefined;
  /** An error message. It takes the place of the hint, sets `aria-invalid` and is announced. */
  error?: string | undefined;
  /** The character limit of the counter under the field. A longer text stays, and the counter turns to the error colour. */
  count?: number | undefined;
}

/** The props of a text field that the frame around the control takes. */
const FRAME_PROPS = ['label', 'hint', 'error', 'tip', 'tipLabel', 'aside', 'labelHidden', 'reserveLine', 'class'] as const;

/** The length of the text as typed, or of the last `value` of the parent. The field calls the second entry on each input. */
function createLength(value: Accessor<unknown>): [Accessor<number>, (event: { target: EventTarget | null }) => void] {
  const lengthOf = (): number => String(value() ?? '').length;
  const [length, setLength] = createSignal(lengthOf());
  createEffect(on(value, () => setLength(lengthOf()), { defer: true }));
  return [length, (event) => setLength((event.target as HTMLInputElement | HTMLTextAreaElement).value.length)];
}

/** The counter of a text field, for a field with a limit. */
const counterOf = (length: number, max: number | undefined): FieldCount | undefined => (max === undefined ? undefined : { length, max });

export interface InputProps extends Omit<JSX.InputHTMLAttributes<HTMLInputElement>, 'prefix' | 'size'>, TextFieldProps {
  /** The height: `sm`, `md` (default) or `lg`. A number is the native `size`, the width in characters. */
  size?: TextInputSize | number | undefined;
  /** An icon inside the field, before the text. */
  icon?: JSX.Element;
  /** A tinted cell before the text, such as `https://`. */
  prefix?: JSX.Element;
  /** A tinted cell after the text, such as `%`. */
  suffix?: JSX.Element;
  /** Inside the field after the text: an icon or a small icon button. */
  end?: JSX.Element;
}

/** The button that empties a search. */
function ClearButton(): JSX.Element {
  const k = useKitClass('input');
  const words = useKitText();
  return (
    <button
      type="button"
      class={k('clear')}
      aria-label={words.clear}
      onClick={(event) => {
        const field = event.currentTarget.parentElement?.querySelector('input');
        if (field) clearField(field);
      }}
    >
      <X aria-hidden="true" />
    </button>
  );
}

/** A text field. With `type="search"` a button empties it while it holds a text. */
export function Input(props: InputProps): JSX.Element {
  const k = useKitClass('input');
  const [frame, local, rest] = splitProps(props, FRAME_PROPS, ['count', 'size', 'icon', 'prefix', 'suffix', 'end', 'id']);
  const id = local.id ?? createUniqueId();
  const [length, read] = createLength(() => props.value);
  const search = (): boolean => props.type === 'search';
  const clears = (): boolean => search() && length() > 0 && !props.disabled && !props.readOnly && !props.readonly;
  const look = (): 'sm' | 'lg' | undefined => (local.size === 'sm' || local.size === 'lg' ? local.size : undefined);
  const framed = (): boolean => Boolean(local.icon || local.prefix || local.suffix || local.end);
  return (
    <FieldFrame {...frame} block="input" id={id} count={counterOf(length(), local.count)}>
      <span class={k('control', framed() && 'framed', search() && 'search', look())}>
        <Show when={local.prefix}>
          <span class={k('prefix')}>{local.prefix}</span>
        </Show>
        <Show when={local.icon}>
          <span class={k('icon')}>{local.icon}</span>
        </Show>
        <input {...rest} size={typeof local.size === 'number' ? local.size : undefined} {...fieldControl(id, frame)} class={k('field', look())} on:input={read} />
        <Show when={clears()}>
          <ClearButton />
        </Show>
        <Show when={local.end}>
          <span class={k('end')}>{local.end}</span>
        </Show>
        <Show when={local.suffix}>
          <span class={k('suffix')}>{local.suffix}</span>
        </Show>
      </span>
    </FieldFrame>
  );
}

export interface TextareaProps extends JSX.TextareaHTMLAttributes<HTMLTextAreaElement>, TextFieldProps {
  /** Sets the padding and the least height. Default `md`. */
  size?: TextInputSize | undefined;
  /** Grows with the text from `rows` lines (default 1) to `maxRows`, then scrolls. */
  autoGrow?: boolean | undefined;
  /** The most lines of a field with `autoGrow`. Default 6. */
  maxRows?: number | undefined;
}

/** Keeps the height of a text area at its text while `on`. Returns the call for a change of the text. */
function createAutoGrow(on: Accessor<boolean>, field: Accessor<HTMLTextAreaElement | undefined>, rows: Accessor<GrowRows>, value: Accessor<unknown>): () => void {
  createEffect(() => {
    const el = field();
    if (on() && el) onCleanup(watchGrow(el, rows));
  });
  const grow = (): void => {
    const el = field();
    if (on() && el) growField(el, rows());
  };
  createEffect(() => {
    value();
    grow();
  });
  return grow;
}

export function Textarea(props: TextareaProps): JSX.Element {
  const k = useKitClass('textarea');
  const [frame, local, rest] = splitProps(props, FRAME_PROPS, ['count', 'size', 'autoGrow', 'maxRows', 'rows', 'id', 'ref']);
  const id = local.id ?? createUniqueId();
  let field: HTMLTextAreaElement | undefined;
  const [length, read] = createLength(() => props.value);
  const grows = (): boolean => local.autoGrow === true;
  const rows = (): GrowRows => ({ min: Number(local.rows ?? 1), max: local.maxRows ?? GROW_MAX_ROWS });
  const grow = createAutoGrow(
    grows,
    () => field,
    rows,
    () => props.value,
  );
  const keep = (el: HTMLTextAreaElement): void => {
    field = el;
    if (typeof local.ref === 'function') local.ref(el);
  };
  return (
    <FieldFrame {...frame} block="textarea" id={id} count={counterOf(length(), local.count)}>
      <textarea
        {...rest}
        {...fieldControl(id, frame)}
        ref={keep}
        rows={local.rows ?? (grows() ? 1 : undefined)}
        class={k('field', local.size !== 'md' && local.size, grows() && 'grow')}
        on:input={(event) => {
          read(event);
          grow();
        }}
      />
    </FieldFrame>
  );
}
