/** @jsxImportSource solid-js */
import { type Accessor, createEffect, createSignal, createUniqueId, type JSX, on, Show, splitProps } from 'solid-js';
import { useKitClass } from './context.tsx';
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

/** The counter of a text field: the length of the text as typed, or of the last `value` of the parent. */
function createCount(max: Accessor<number | undefined>, value: Accessor<unknown>): [Accessor<FieldCount | undefined>, (event: { target: EventTarget | null }) => void] {
  const lengthOf = (): number => String(value() ?? '').length;
  const [length, setLength] = createSignal(lengthOf());
  createEffect(on(value, () => setLength(lengthOf()), { defer: true }));
  const counter = (): FieldCount | undefined => {
    const limit = max();
    return limit === undefined ? undefined : { length: length(), max: limit };
  };
  return [counter, (event) => setLength((event.target as HTMLInputElement | HTMLTextAreaElement).value.length)];
}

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

export function Input(props: InputProps): JSX.Element {
  const k = useKitClass('input');
  const [frame, local, rest] = splitProps(props, FRAME_PROPS, ['count', 'size', 'icon', 'prefix', 'suffix', 'end', 'id']);
  const id = local.id ?? createUniqueId();
  const [counter, read] = createCount(
    () => local.count,
    () => props.value,
  );
  const look = (): 'sm' | 'lg' | undefined => (local.size === 'sm' || local.size === 'lg' ? local.size : undefined);
  const framed = (): boolean => Boolean(local.icon || local.prefix || local.suffix || local.end);
  return (
    <FieldFrame {...frame} block="input" id={id} count={counter()}>
      <span class={k('control', framed() && 'framed', look())}>
        <Show when={local.prefix}>
          <span class={k('prefix')}>{local.prefix}</span>
        </Show>
        <Show when={local.icon}>
          <span class={k('icon')}>{local.icon}</span>
        </Show>
        <input {...rest} size={typeof local.size === 'number' ? local.size : undefined} {...fieldControl(id, frame)} class={k('field', look())} on:input={read} />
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
}

export function Textarea(props: TextareaProps): JSX.Element {
  const k = useKitClass('textarea');
  const [frame, local, rest] = splitProps(props, FRAME_PROPS, ['count', 'size', 'id']);
  const id = local.id ?? createUniqueId();
  const [counter, read] = createCount(
    () => local.count,
    () => props.value,
  );
  return (
    <FieldFrame {...frame} block="textarea" id={id} count={counter()}>
      <textarea {...rest} {...fieldControl(id, frame)} class={k('field', local.size !== 'md' && local.size)} on:input={read} />
    </FieldFrame>
  );
}
