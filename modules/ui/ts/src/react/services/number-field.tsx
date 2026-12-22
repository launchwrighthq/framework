/** @jsxImportSource react */
import Minus from 'lucide-react/icons/minus';
import Plus from 'lucide-react/icons/plus';
import type { KeyboardEvent, ReactNode } from 'react';
import { canStep, numberInputMode, stepNumber, stepOfKey } from '../../services/number-step.mts';
import { cx, useKitClass } from './context.tsx';
import { Field, type FieldExtras } from './field.tsx';
import '../../services/kit-css/number-field.css';

export interface NumberFieldProps extends FieldExtras {
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  min?: number | undefined;
  max?: number | undefined;
  step?: number | undefined;
  /** The unit after the control, such as `days`. */
  suffix?: string | undefined;
  placeholder?: string | undefined;
  hint?: string | undefined;
  /** An error message. It sets `aria-invalid` and is announced. */
  error?: string | undefined;
  /** The accessible name of the minus button. Default "Decrease". */
  decreaseLabel?: string | undefined;
  /** The accessible name of the plus button. Default "Increase". */
  increaseLabel?: string | undefined;
  /** The `name` of the input in a form. */
  name?: string | undefined;
  id?: string | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
}

/**
 * A number input between two step buttons. The arrow keys step by `step`, and Page Up and Page
 * Down by 10 steps. The value is the text as typed, so an empty or half-typed value stays.
 */
export function NumberField(props: NumberFieldProps): ReactNode {
  const { value, onChange, min, max, step, suffix, placeholder, decreaseLabel, increaseLabel, name, id, disabled, className, ...field } = props;
  const k = useKitClass('number-field');
  const limits = { min, max, step };
  const stepButton = (direction: 1 | -1, label: string, icon: ReactNode): ReactNode => (
    <button
      type="button"
      className={k('step')}
      aria-label={label}
      // The keyboard steps with the arrow keys, so a button adds no Tab stop.
      tabIndex={-1}
      disabled={disabled === true || !canStep(value, direction, limits)}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onChange(stepNumber(value, direction, limits))}
    >
      {icon}
    </button>
  );
  const onKeyDown = (event: KeyboardEvent): void => {
    const next = stepOfKey(event.key, value, limits);
    if (next === undefined) return;
    event.preventDefault();
    if (next !== value) onChange(next);
  };
  return (
    <Field {...field} {...(id === undefined ? {} : { id })} className={cx(k('root'), className)}>
      {(control) => (
        <span className={k('control')}>
          <span className={k('box')}>
            {stepButton(-1, decreaseLabel ?? 'Decrease', <Minus aria-hidden="true" />)}
            <input
              {...control}
              aria-describedby={cx(control['aria-describedby'], suffix && `${control.id}-unit`) || undefined}
              type="number"
              inputMode={numberInputMode(limits)}
              className={k('field')}
              {...{ name, min, max, step, value, placeholder, disabled }}
              onChange={(event) => onChange(event.target.value)}
              onKeyDown={onKeyDown}
            />
            {stepButton(1, increaseLabel ?? 'Increase', <Plus aria-hidden="true" />)}
          </span>
          {suffix ? (
            <span id={`${control.id}-unit`} className={k('suffix')}>
              {suffix}
            </span>
          ) : null}
        </span>
      )}
    </Field>
  );
}
