/** @jsxImportSource react */
import { type InputHTMLAttributes, type ReactNode, useEffect, useRef, useState } from 'react';
import { cx, useKitClass, useKitPlatform } from './context.tsx';
import '../../services/kit-css/check-inputs.css';

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: ReactNode;
  /** Draws the mixed state of a parent whose children are not all on. The value of the box stays `checked`. */
  indeterminate?: boolean | undefined;
  /** Marks the box invalid (`aria-invalid`). */
  invalid?: boolean | undefined;
}

export function Checkbox({ label, indeterminate, invalid, className, ...rest }: CheckboxProps): ReactNode {
  const k = useKitClass('checkbox');
  const box = useRef<HTMLInputElement>(null);
  // The mixed state is a DOM property only, and a click clears it, so each render sets it again.
  useEffect(() => {
    if (box.current !== null) box.current.indeterminate = indeterminate === true;
  });
  return (
    <label className={cx(k('root'), className)}>
      <input {...rest} {...(invalid ? { 'aria-invalid': true } : {})} ref={box} type="checkbox" className={k('box')} />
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
  /** Marks the switch invalid (`aria-invalid`). */
  invalid?: boolean | undefined;
  /** Fires the `selection` haptic of the host on a change. It needs a `KitProvider` with `platform`. */
  haptic?: boolean | undefined;
  id?: string;
  className?: string;
}

/** A switch (`role="switch"`): a button, so Space and Enter flip it. */
export function Toggle({ label, checked, defaultChecked, onChange, disabled, invalid, haptic, id, className }: ToggleProps): ReactNode {
  const k = useKitClass('toggle');
  const platform = useKitPlatform();
  const [own, setOwn] = useState(defaultChecked ?? false);
  const on = checked ?? own;
  return (
    <button
      type="button"
      role="switch"
      id={id}
      className={cx(k('root'), className)}
      aria-checked={on ? 'true' : 'false'}
      aria-invalid={invalid ? 'true' : undefined}
      disabled={disabled}
      onClick={() => {
        if (haptic) platform?.haptic('selection');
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
