/** @jsxImportSource react */
import { type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes, useId, useState } from 'react';
import { useKitClass } from './context.tsx';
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

/** The counter of a text field: the length of `value`, else of the text as typed. */
function useCount(max: number | undefined, value: unknown, initial: unknown): [FieldCount | undefined, (text: string) => void] {
  const [typed, setTyped] = useState(() => String(initial ?? '').length);
  if (max === undefined) return [undefined, () => undefined];
  return [{ length: value === undefined || value === null ? typed : String(value).length, max }, (text) => setTyped(text.length)];
}

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement>, TextFieldProps {
  /** Sets the padding and the least height. Default `md`. */
  size?: TextInputSize | undefined;
}

export function Textarea({ label, hint, error, tip, tipLabel, aside, labelHidden, reserveLine, count, size, id, className, onChange, ...rest }: TextareaProps): ReactNode {
  const k = useKitClass('textarea');
  const auto = useId();
  const fieldId = id ?? auto;
  const [counter, read] = useCount(count, rest.value, rest.defaultValue);
  return (
    <FieldFrame block="textarea" id={fieldId} {...{ label, hint, error, tip, tipLabel, aside, labelHidden, reserveLine }} count={counter} {...(className === undefined ? {} : { className })}>
      <textarea
        {...rest}
        {...fieldControl(fieldId, hint, error)}
        className={k('field', size !== 'md' && size)}
        onChange={(event) => {
          read(event.target.value);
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

export function Input({ label, hint, error, tip, tipLabel, aside, labelHidden, reserveLine, count, size, icon, prefix, suffix, end, id, className, onChange, ...rest }: InputProps): ReactNode {
  const k = useKitClass('input');
  const auto = useId();
  const fieldId = id ?? auto;
  const [counter, read] = useCount(count, rest.value, rest.defaultValue);
  const look = typeof size === 'number' || size === 'md' ? undefined : size;
  const framed = Boolean(icon || prefix || suffix || end);
  return (
    <FieldFrame block="input" id={fieldId} {...{ label, hint, error, tip, tipLabel, aside, labelHidden, reserveLine }} count={counter} {...(className === undefined ? {} : { className })}>
      {/* The span is always there, so an addon that appears while the user types keeps the focus in the input. */}
      <span className={k('control', framed && 'framed', look)}>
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
        {end ? <span className={k('end')}>{end}</span> : null}
        {suffix ? <span className={k('suffix')}>{suffix}</span> : null}
      </span>
    </FieldFrame>
  );
}
