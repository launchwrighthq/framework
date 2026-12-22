/** @jsxImportSource react */
import CircleExclamationPoint from 'lucide-react/icons/circle-exclamation-point';
import { type ReactNode, useId } from 'react';
import type { ChoiceItem } from './choice-item.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/radio-group.css';

export interface RadioItem extends ChoiceItem {
  /** A muted line under the label. */
  hint?: ReactNode;
}

export interface RadioGroupProps {
  legend: ReactNode;
  items: readonly RadioItem[];
  value: string;
  onChange: (value: string) => void;
  /** The `name` of the radios. Default: a unique id. */
  name?: string;
  /** `horizontal` puts the choices in one row that wraps. Default `vertical`. */
  orientation?: 'vertical' | 'horizontal' | undefined;
  /** An error message. It marks the group invalid and is announced. */
  error?: string | undefined;
  /** Marks the group invalid without a message. */
  invalid?: boolean | undefined;
  /** Turns every choice off. */
  disabled?: boolean | undefined;
  className?: string;
}

/** Native radios in a `fieldset` with a `legend`, so the arrow keys and the form work as the browser defines. */
export function RadioGroup({ legend, items, value, onChange, name, orientation, error, invalid, disabled, className }: RadioGroupProps): ReactNode {
  const k = useKitClass('radio-group');
  const auto = useId();
  const bad = Boolean(error) || invalid === true;
  return (
    <fieldset
      className={cx(k('root', orientation === 'horizontal' && 'horizontal'), className)}
      role={bad ? 'radiogroup' : undefined}
      aria-invalid={bad ? 'true' : undefined}
      aria-describedby={error ? `${auto}-error` : undefined}
      disabled={disabled}
    >
      <legend className={k('legend')}>{legend}</legend>
      {items.map((item, index) => (
        <label key={item.value} className={k('item')}>
          <input
            type="radio"
            className={k('input')}
            name={name ?? auto}
            value={item.value}
            checked={item.value === value}
            disabled={item.disabled}
            aria-labelledby={item.hint ? `${auto}-${index}-label` : undefined}
            aria-describedby={item.hint ? `${auto}-${index}-hint` : undefined}
            onChange={() => onChange(item.value)}
          />
          <span id={item.hint ? `${auto}-${index}-label` : undefined} className={k('label')}>
            {item.label}
          </span>
          {item.hint ? (
            <span id={`${auto}-${index}-hint`} className={k('hint')}>
              {item.hint}
            </span>
          ) : null}
        </label>
      ))}
      {error ? (
        <p id={`${auto}-error`} className={k('error')} role="alert">
          <CircleExclamationPoint aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : null}
    </fieldset>
  );
}
