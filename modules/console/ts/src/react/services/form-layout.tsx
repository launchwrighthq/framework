// The form layout of a long console form: sections in cards with one or two columns of fields, a
// preview column that stays in view, and a footer with the actions that sticks to the bottom of
// the window. A field carries its label, an info tip, a hint, a character counter and its error.
import { cx, InfoTooltip, ToggleGroup, useKitClass } from '@launchwrighthq/ui/react';
import { type ReactNode, useId } from 'react';
import { useConsole } from './context.tsx';

export interface FormLayoutProps {
  /** The sections of the form. */
  children: ReactNode;
  /** The column on the right, for example a `PhonePreview`. It stays in view while the form scrolls. */
  aside?: ReactNode;
  /** The actions, drawn in a `StickyFooter`. */
  footer?: ReactNode;
  className?: string;
}

/** The page grid of a long form: the sections, the preview column and the sticky footer. */
export function FormLayout({ children, aside, footer, className }: FormLayoutProps): ReactNode {
  return (
    <div className={cx('lw-console-form-layout', className)} data-aside={aside === undefined ? undefined : 'true'}>
      <div className="lw-console-form-main">{children}</div>
      {aside === undefined ? null : <aside className="lw-console-form-aside">{aside}</aside>}
      {footer === undefined ? null : <StickyFooter>{footer}</StickyFooter>}
    </div>
  );
}

export interface FormSectionProps {
  title: string;
  /** An info tip after the title. */
  info?: string;
  /** Controls on the right of the section head. */
  actions?: ReactNode;
  /** One or two columns of fields. Default 1. */
  columns?: 1 | 2;
  children: ReactNode;
}

/** A card of the form with a head and a grid of fields. */
export function FormSection({ title, info, actions, columns = 1, children }: FormSectionProps): ReactNode {
  const id = useId();
  return (
    <section className="lw-console-form-section" aria-labelledby={id}>
      <header className="lw-console-form-section-head">
        <h2 id={id}>{title}</h2>
        {info === undefined ? null : <InfoTooltip text={info} />}
        {actions === undefined ? null : <div className="lw-console-form-section-actions">{actions}</div>}
      </header>
      <div className="lw-console-form-fields" data-columns={columns}>
        {children}
      </div>
    </section>
  );
}

/** The props that a `FormField` gives its control. */
export interface FormControlProps {
  id: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
}

export interface FormFieldProps {
  label: string;
  /** An info tip after the label. */
  info?: string;
  /** A muted line under the control. */
  hint?: string;
  /** The error of the field. It replaces the hint. */
  error?: string | undefined;
  /** The counter under the control: `length` of `max` characters. Over `max` it shows as an error. */
  count?: { length: number; max: number };
  /** Takes the whole row of a two-column section. */
  wide?: boolean;
  children: (control: FormControlProps) => ReactNode;
}

/** A labelled field with an info tip, a hint or an error, and a character counter. */
export function FormField({ label, info, hint, error, count, wide, children }: FormFieldProps): ReactNode {
  const { t } = useConsole();
  const id = useId();
  const note = error ?? hint;
  const control: FormControlProps = {
    id,
    ...(note === undefined ? {} : { 'aria-describedby': `${id}-note` }),
    ...(error === undefined ? {} : { 'aria-invalid': true as const }),
  };
  return (
    <div className="lw-console-field" data-wide={wide ? 'true' : undefined}>
      <div className="lw-console-field-head">
        <label htmlFor={id}>{label}</label>
        {info === undefined ? null : <InfoTooltip text={info} label={t('console.form.info', { label })} />}
      </div>
      {children(control)}
      {note === undefined && count === undefined ? null : (
        <div className="lw-console-field-foot">
          {note === undefined ? null : (
            <p id={`${id}-note`} className={error === undefined ? 'lw-console-field-hint' : 'lw-console-field-error'} role={error === undefined ? undefined : 'alert'}>
              {note}
            </p>
          )}
          {count === undefined ? null : (
            <span className="lw-console-field-count" data-over={count.length > count.max ? 'true' : undefined}>
              {t('console.form.count', { count: count.length, max: count.max })}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export interface ChipOption {
  value: string;
  label: string;
}

export interface ChipPickerProps {
  /** The name of the group for assistive technology. */
  label: string;
  options: readonly ChipOption[];
  value: string;
  onChange: (value: string) => void;
}

/** One choice of a few, as chips. The chip on is `aria-pressed`. */
export function ChipPicker({ label, options, value, onChange }: ChipPickerProps): ReactNode {
  return <ToggleGroup label={label} items={options} value={value} onChange={onChange} className="lw-console-chip-picker" />;
}

export interface ChipMultiPickerProps {
  label: string;
  options: readonly ChipOption[];
  value: readonly string[];
  onChange: (value: string[]) => void;
}

/** Any number of a few choices, as chips. A click turns one chip on or off; the value keeps the option order. */
export function ChipMultiPicker({ label, options, value, onChange }: ChipMultiPickerProps): ReactNode {
  const k = useKitClass('toggle-group');
  const toggle = (picked: string): void => {
    const on = value.includes(picked) ? value.filter((v) => v !== picked) : [...value, picked];
    onChange(options.map((o) => o.value).filter((v) => on.includes(v)));
  };
  return (
    <div role="group" aria-label={label} className={cx(k('root'), 'lw-console-chip-picker')}>
      {options.map((option) => {
        const on = value.includes(option.value);
        return (
          <button key={option.value} type="button" className={k('item', on && 'on')} aria-pressed={on ? 'true' : 'false'} onClick={() => toggle(option.value)}>
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** The actions of a form in a bar that sticks to the bottom of the window. */
export function StickyFooter({ children }: { children: ReactNode }): ReactNode {
  return <div className="lw-console-sticky-footer">{children}</div>;
}
