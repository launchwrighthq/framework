/** @jsxImportSource solid-js */
import { createUniqueId, type JSX } from 'solid-js';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/code-input.css';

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
