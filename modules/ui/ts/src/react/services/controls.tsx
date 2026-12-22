/** @jsxImportSource react */
import {
  useId,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import ChevronDown from 'lucide-react/icons/chevron-down';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/controls.css';

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: ReactNode;
  hint?: string | undefined;
  /** An error message. It sets `aria-invalid` and is announced. */
  error?: string | undefined;
}

export function Textarea({ label, hint, error, id, className, ...rest }: TextareaProps): ReactNode {
  const k = useKitClass('textarea');
  const auto = useId();
  const fieldId = id ?? auto;
  const describedBy = cx(hint && `${fieldId}-hint`, error && `${fieldId}-error`) || undefined;
  return (
    <div className={cx(k('root'), className)}>
      <label className={k('label')} htmlFor={fieldId}>
        {label}
      </label>
      <textarea {...rest} id={fieldId} className={k('field')} aria-invalid={error ? 'true' : undefined} aria-describedby={describedBy} />
      {hint ? (
        <p id={`${fieldId}-hint`} className={k('hint')}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${fieldId}-error`} className={k('error')} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant | undefined;
  size?: ButtonSize;
  /** Marks the button busy (`aria-busy`) and blocks clicks. */
  loading?: boolean | undefined;
  /** A leading icon, such as `<Plus />` of `lucide-react` on a create action. */
  icon?: ReactNode;
}

export function Button({ variant, size, loading, icon, className, type, disabled, children, ...rest }: ButtonProps): ReactNode {
  const k = useKitClass('button');
  return (
    <button
      {...rest}
      type={type ?? 'button'}
      className={cx(k('root', variant ?? 'primary', size ?? 'md'), className)}
      disabled={disabled || loading}
      aria-busy={loading ? 'true' : undefined}
    >
      {icon}
      {children}
    </button>
  );
}

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label: ReactNode;
  hint?: string | undefined;
  /** An error message. It sets `aria-invalid` and is announced. */
  error?: string | undefined | undefined;
}

export function Input({ label, hint, error, id, className, ...rest }: InputProps): ReactNode {
  const k = useKitClass('input');
  const auto = useId();
  const fieldId = id ?? auto;
  const describedBy = cx(hint && `${fieldId}-hint`, error && `${fieldId}-error`) || undefined;
  return (
    <div className={cx(k('root'), className)}>
      <label className={k('label')} htmlFor={fieldId}>
        {label}
      </label>
      <input {...rest} id={fieldId} className={k('field')} aria-invalid={error ? 'true' : undefined} aria-describedby={describedBy} />
      {hint ? (
        <p id={`${fieldId}-hint`} className={k('hint')}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${fieldId}-error`} className={k('error')} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: ReactNode;
  options: SelectOption[];
  /** A first, disabled option shown while nothing is chosen. */
  placeholder?: string;
  /** An error message. It sets `aria-invalid` and is announced. */
  error?: string | undefined;
}

export function Select({ label, options, placeholder, error, id, className, ...rest }: SelectProps): ReactNode {
  const k = useKitClass('select');
  const auto = useId();
  const fieldId = id ?? auto;
  return (
    <div className={cx(k('root'), className)}>
      <label className={k('label')} htmlFor={fieldId}>
        {label}
      </label>
      <span className={k('control')}>
        <select {...rest} id={fieldId} className={k('field')} aria-invalid={error ? 'true' : undefined} aria-describedby={error ? `${fieldId}-error` : undefined}>
          {placeholder ? (
            <option value="" disabled>
              {placeholder}
            </option>
          ) : null}
          {options.map((option) => (
            <option key={option.value} value={option.value} disabled={option.disabled}>
              {option.label}
            </option>
          ))}
        </select>
        {rest.multiple || rest.size ? null : <ChevronDown className={k('chevron')} aria-hidden="true" />}
      </span>
      {error ? (
        <p id={`${fieldId}-error`} className={k('error')} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: ReactNode;
}

export function Checkbox({ label, className, ...rest }: CheckboxProps): ReactNode {
  const k = useKitClass('checkbox');
  return (
    <label className={cx(k('root'), className)}>
      <input {...rest} type="checkbox" className={k('box')} />
      <span className={k('label')}>{label}</span>
    </label>
  );
}

export interface ToggleProps {
  label: ReactNode;
  /** The state when the parent owns it. Leave it out to let the toggle keep its own state. */
  checked?: boolean;
  defaultChecked?: boolean;
  onChange?: (checked: boolean) => void;
  disabled?: boolean;
  id?: string;
  className?: string;
}

/** A switch (`role="switch"`): a button, so Space and Enter flip it. */
export function Toggle({ label, checked, defaultChecked, onChange, disabled, id, className }: ToggleProps): ReactNode {
  const k = useKitClass('toggle');
  const [own, setOwn] = useState(defaultChecked ?? false);
  const on = checked ?? own;
  return (
    <button
      type="button"
      role="switch"
      id={id}
      className={cx(k('root'), className)}
      aria-checked={on ? 'true' : 'false'}
      disabled={disabled}
      onClick={() => {
        setOwn(!on);
        onChange?.(!on);
      }}
    >
      <span className={k('track')} aria-hidden="true">
        <span className={k('thumb')} />
      </span>
      <span className={k('label')}>{label}</span>
    </button>
  );
}
