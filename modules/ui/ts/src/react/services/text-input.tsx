/** @jsxImportSource react */
import X from 'lucide-react/icons/x';
import { type InputHTMLAttributes, type ReactNode, type RefObject, type TextareaHTMLAttributes, useId, useLayoutEffect, useRef, useState } from 'react';
import { GROW_MAX_ROWS, growField, watchGrow } from '../../services/auto-grow.mts';
import { clearField } from '../../services/clear-field.mts';
import { useKitClass, useKitText } from './context.tsx';
import { fieldControl, type FieldCount, type FieldExtras, FieldFrame } from './field.tsx';
import '../../services/kit-css/text-input.css';

/** The height of a text field: 32, 36 or 44 px. */
export type TextInputSize = 'sm' | 'md' | 'lg';

interface TextFieldProps extends FieldExtras {
  label: ReactNode;
  hint?: string | undefined;
  /** An error message. It takes the place of the hint, sets `aria-invalid` and is announced. */
  error?: string | undefined;
  /** The character limit of the counter under the field. A longer text stays, and the counter turns to the error colour. */
  count?: number | undefined;
}

/** The length of a text field: of `value`, else of the text as typed. The field calls the second entry on each change. */
function useLength(value: unknown, initial: unknown): [number, (text: string) => void] {
  const [typed, setTyped] = useState(() => String(initial ?? '').length);
  return [value === undefined || value === null ? typed : String(value).length, (text) => setTyped(text.length)];
}

/** The counter of a text field, for a field with a limit. */
const counterOf = (length: number, max: number | undefined): FieldCount | undefined => (max === undefined ? undefined : { length, max });

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement>, TextFieldProps {
  /** Sets the padding and the least height. Default `md`. */
  size?: TextInputSize | undefined;
  /** Grows with the text from `rows` lines (default 1) to `maxRows`, then scrolls. */
  autoGrow?: boolean | undefined;
  /** The most lines of a field with `autoGrow`. Default 6. */
  maxRows?: number | undefined;
}

/** Keeps the height of a text area with `autoGrow` at its text. Returns the call for a change of the text. */
function useAutoGrow(on: boolean, field: RefObject<HTMLTextAreaElement | null>, min: number, max: number, value: unknown): () => void {
  const rows = useRef({ min, max });
  rows.current = { min, max };
  useLayoutEffect(() => (on && field.current ? watchGrow(field.current, () => rows.current) : undefined), [on, field]);
  const grow = (): void => {
    if (on && field.current) growField(field.current, rows.current);
  };
  useLayoutEffect(grow, [on, field, min, max, value]);
  return grow;
}

export function Textarea({ label, hint, error, tip, tipLabel, aside, labelHidden, reserveLine, count, size, autoGrow = false, maxRows = GROW_MAX_ROWS, id, className, onChange, ...rest }: TextareaProps): ReactNode {
  const k = useKitClass('textarea');
  const auto = useId();
  const fieldId = id ?? auto;
  const field = useRef<HTMLTextAreaElement>(null);
  const [length, read] = useLength(rest.value, rest.defaultValue);
  const rows = rest.rows ?? (autoGrow ? 1 : undefined);
  const grow = useAutoGrow(autoGrow, field, rows ?? 1, maxRows, rest.value);
  return (
    <FieldFrame block="textarea" id={fieldId} {...{ label, hint, error, tip, tipLabel, aside, labelHidden, reserveLine }} count={counterOf(length, count)} {...(className === undefined ? {} : { className })}>
      <textarea
        {...rest}
        {...fieldControl(fieldId, hint, error)}
        ref={field}
        rows={rows}
        className={k('field', size !== 'md' && size, autoGrow && 'grow')}
        onChange={(event) => {
          read(event.target.value);
          grow();
          onChange?.(event);
        }}
      />
    </FieldFrame>
  );
}

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'prefix' | 'size'>, TextFieldProps {
  /** The height: `sm`, `md` (default) or `lg`. A number is the native `size`, the width in characters. */
  size?: TextInputSize | number | undefined;
  /** An icon inside the field, before the text. */
  icon?: ReactNode;
  /** A tinted cell before the text, such as `https://`. */
  prefix?: ReactNode;
  /** A tinted cell after the text, such as `%`. */
  suffix?: ReactNode;
  /** Inside the field after the text: an icon or a small icon button. */
  end?: ReactNode;
}

/** The button that empties a search. */
function ClearButton(): ReactNode {
  const k = useKitClass('input');
  const words = useKitText();
  return (
    <button
      type="button"
      className={k('clear')}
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
export function Input({ label, hint, error, tip, tipLabel, aside, labelHidden, reserveLine, count, size, icon, prefix, suffix, end, id, className, onChange, ...rest }: InputProps): ReactNode {
  const k = useKitClass('input');
  const auto = useId();
  const fieldId = id ?? auto;
  const [length, read] = useLength(rest.value, rest.defaultValue);
  const search = rest.type === 'search';
  const clears = search && length > 0 && !rest.disabled && !rest.readOnly;
  const look = typeof size === 'number' || size === 'md' ? undefined : size;
  const framed = Boolean(icon || prefix || suffix || end);
  return (
    <FieldFrame block="input" id={fieldId} {...{ label, hint, error, tip, tipLabel, aside, labelHidden, reserveLine }} count={counterOf(length, count)} {...(className === undefined ? {} : { className })}>
      {/* The span is always there, so an addon that appears while the user types keeps the focus in the input. */}
      <span className={k('control', framed && 'framed', search && 'search', look)}>
        {prefix ? <span className={k('prefix')}>{prefix}</span> : null}
        {icon ? <span className={k('icon')}>{icon}</span> : null}
        <input
          key="field"
          {...rest}
          {...(typeof size === 'number' ? { size } : {})}
          {...fieldControl(fieldId, hint, error)}
          className={k('field', look)}
          onChange={(event) => {
            read(event.target.value);
            onChange?.(event);
          }}
        />
        {clears ? <ClearButton /> : null}
        {end ? <span className={k('end')}>{end}</span> : null}
        {suffix ? <span className={k('suffix')}>{suffix}</span> : null}
      </span>
    </FieldFrame>
  );
}
