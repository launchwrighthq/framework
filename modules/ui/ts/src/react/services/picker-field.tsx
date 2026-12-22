/** @jsxImportSource react */
import ChevronDown from 'lucide-react/icons/chevron-down';
import { type ReactNode, useId } from 'react';
import { useKitClass } from './context.tsx';
import { Field, type FieldExtras } from './field.tsx';
import '../../services/kit-css/picker-field.css';

export interface PickerFieldProps extends FieldExtras {
  label: ReactNode;
  /** The picked value. Without one the field shows `placeholder`. */
  value?: ReactNode;
  placeholder?: string | undefined;
  /** Before the value, such as an icon or a logo (`img`, 20 px). */
  icon?: ReactNode;
  /** Opens the list that the value comes from, such as a `Sheet`. The caller owns it. */
  onOpen: () => void;
  /** True while that list is open. It sets `aria-expanded`. */
  open?: boolean | undefined;
  hint?: string | undefined;
  /** An error message. It takes the place of the hint and is announced. */
  error?: string | undefined;
  /** The height: 32, 36 (default) or 44 px. */
  size?: 'sm' | 'md' | 'lg' | undefined;
  disabled?: boolean | undefined;
  id?: string | undefined;
  className?: string | undefined;
}

/** A field that shows one picked value and opens the list of it: a button with the look of an input. */
export function PickerField({ label, value, placeholder, icon, onOpen, open, size, disabled, id, className, ...field }: PickerFieldProps): ReactNode {
  const k = useKitClass('picker-field');
  const auto = useId();
  const fieldId = id ?? auto;
  const empty = value === undefined || value === null || value === '';
  return (
    <Field {...field} id={fieldId} label={<span id={`${fieldId}-name`}>{label}</span>} {...(className === undefined ? {} : { className })}>
      {(control) => (
        <button
          type="button"
          id={control.id}
          className={k('root', size !== 'md' && size, field.error && 'invalid')}
          aria-labelledby={`${fieldId}-name ${fieldId}-value`}
          aria-describedby={control['aria-describedby']}
          aria-haspopup="dialog"
          aria-expanded={open}
          disabled={disabled}
          onClick={onOpen}
        >
          {icon ? <span className={k('icon')}>{icon}</span> : null}
          <span id={`${fieldId}-value`} className={k('value', empty && 'empty')}>
            {empty ? placeholder : value}
          </span>
          <ChevronDown className={k('chevron')} aria-hidden="true" />
        </button>
      )}
    </Field>
  );
}
