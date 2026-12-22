/** @jsxImportSource react */
import { type ReactNode, useId } from 'react';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/code-input.css';

export interface CodeInputProps {
  label: ReactNode;
  /** The count of digits. Default 6. */
  length?: number;
  value: string;
  onChange: (value: string) => void;
  /** Called once when the last digit is typed. */
  onComplete?: (value: string) => void;
  id?: string;
  className?: string;
}

/** A one-time code field: digits only, the length cap, and the browser's one-time-code fill. */
export function CodeInput({ label, length, value, onChange, onComplete, id, className }: CodeInputProps): ReactNode {
  const k = useKitClass('code-input');
  const auto = useId();
  const size = length ?? 6;
  return (
    <div className={cx(k('root'), className)}>
      <label className={k('label')} htmlFor={id ?? auto}>
        {label}
      </label>
      <input
        id={id ?? auto}
        className={k('field')}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern={`[0-9]{${size}}`}
        maxLength={size}
        value={value}
        onChange={(event) => {
          const digits = event.target.value.replace(/\D/g, '').slice(0, size);
          onChange(digits);
          if (digits.length === size && value.length !== size) onComplete?.(digits);
        }}
      />
    </div>
  );
}
