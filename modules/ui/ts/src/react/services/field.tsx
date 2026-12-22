/** @jsxImportSource react */
import CircleExclamationPoint from 'lucide-react/icons/circle-exclamation-point';
import { type ReactNode, useId } from 'react';
import { cx, useKitClass } from './context.tsx';
import { InfoTooltip } from './tooltip.tsx';
import '../../services/kit-css/field.css';

/** The attributes that `Field` gives its control. Spread them on the input. */
export interface FieldControlProps {
  id: string;
  'aria-describedby': string | undefined;
  'aria-invalid': 'true' | undefined;
}

/** The character counter of a field. */
export interface FieldCount {
  length: number;
  max: number;
  /** The counter as text, for another format. Default: `12/40`. */
  text?: string | undefined;
}

/** The parts around the control that `Field`, `Input`, `Textarea` and `NumberField` share. */
export interface FieldExtras {
  /** The text of an (i) tooltip after the label. */
  tip?: string | undefined;
  /** The accessible name of the (i) button. Default "More information". */
  tipLabel?: string | undefined;
  /** At the right end of the label row, such as a link or a small switch. */
  aside?: ReactNode;
  /** Keeps the label for assistive technology only. */
  labelHidden?: boolean | undefined;
  /**
   * Keeps the 18 px line under the control when it has no message, so an error moves nothing. The
   * line is a live region (`aria-live="polite"`). Default: the line takes space only with a text.
   */
  reserveLine?: boolean | undefined;
}

export interface FieldProps extends FieldExtras {
  label: ReactNode;
  hint?: string | undefined;
  /** An error message. It takes the place of the hint, sets `aria-invalid` and is announced. */
  error?: string | undefined;
  /** The counter at the right end of the line under the control. Over `max` it shows as an error. */
  count?: FieldCount | undefined;
  /** Takes the whole row of a two-column `FormSection`. */
  wide?: boolean | undefined;
  id?: string;
  className?: string;
  /** Renders the control with the attributes that link it to the label, the hint and the error. */
  children: (control: FieldControlProps) => ReactNode;
}

/** The attributes of the control of the field `id`. */
export function fieldControl(id: string, hint: string | undefined, error: string | undefined): FieldControlProps {
  return {
    id,
    'aria-describedby': error ? `${id}-error` : hint ? `${id}-hint` : undefined,
    'aria-invalid': error ? 'true' : undefined,
  };
}

export interface FieldFrameProps extends Omit<FieldProps, 'children' | 'id'> {
  /** The component whose classes the frame takes. */
  block: 'field' | 'input' | 'textarea';
  id: string;
  children: ReactNode;
}

/** The label row over a control and the message line under it. The kit uses it; an app uses `Field`. */
export function FieldFrame({ block, id, label, tip, tipLabel, aside, labelHidden, hint, error, count, reserveLine, wide, className, children }: FieldFrameProps): ReactNode {
  const k = useKitClass(block);
  const part = useKitClass('field');
  const name = (
    <label className={k('label', labelHidden && 'hidden')} htmlFor={id}>
      {label}
    </label>
  );
  const message = error ? (
    <p id={`${id}-error`} className={k('error')} role={reserveLine ? undefined : 'alert'}>
      <CircleExclamationPoint aria-hidden="true" />
      <span>{error}</span>
    </p>
  ) : hint ? (
    <p id={`${id}-hint`} className={k('hint')}>
      {hint}
    </p>
  ) : null;
  return (
    <div className={cx(k('root'), className)} data-wide={wide ? 'true' : undefined}>
      {tip || aside ? (
        <div className={part('head')}>
          {name}
          {tip ? <InfoTooltip text={tip} {...(tipLabel === undefined ? {} : { label: tipLabel })} /> : null}
          {aside ? <div className={part('aside')}>{aside}</div> : null}
        </div>
      ) : (
        name
      )}
      {children}
      {reserveLine || count ? (
        <div className={part('foot')}>
          <div className={part('message')} aria-live={reserveLine ? 'polite' : undefined}>
            {message}
          </div>
          {count ? (
            <span className={part('count')} data-over={count.length > count.max ? 'true' : undefined}>
              {count.text ?? `${count.length}/${count.max}`}
            </span>
          ) : null}
        </div>
      ) : (
        message
      )}
    </div>
  );
}

/** A label, a hint and an error around any control, for a control that is not an `Input`. */
export function Field({ id, hint, error, children, ...frame }: FieldProps): ReactNode {
  const auto = useId();
  const fieldId = id ?? auto;
  return (
    <FieldFrame {...frame} block="field" id={fieldId} hint={hint} error={error}>
      {children(fieldControl(fieldId, hint, error))}
    </FieldFrame>
  );
}
