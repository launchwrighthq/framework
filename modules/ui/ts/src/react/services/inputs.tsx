/** @jsxImportSource react */
// The composed inputs of the React kit: Field, SearchableSelect, MultiSelect, ToggleGroup,
// RadioGroup, CodeInput and CopyButton.
import { type ReactNode, useEffect, useId } from 'react';
import Check from 'lucide-react/icons/check';
import Copy from 'lucide-react/icons/copy';
import { ComboboxMachine } from '../../services/machines/combobox.mts';
import { CopyMachine } from '../../services/machines/copy.mts';
import { applyKey } from '../../services/machines/machine.mts';
import { cx, useKitClass } from './context.tsx';
import { useKitMachine } from './machine.mts';
import { Checkbox, type SelectOption } from './controls.tsx';
import { Popover } from './overlays.tsx';
import '../../services/kit-css/inputs.css';

/** The attributes that `Field` gives its control. Spread them on the input. */
export interface FieldControlProps {
  id: string;
  'aria-describedby': string | undefined;
  'aria-invalid': 'true' | undefined;
}

export interface FieldProps {
  label: ReactNode;
  hint?: string | undefined;
  error?: string | undefined;
  id?: string;
  className?: string;
  /** Renders the control with the attributes that link it to the label, the hint and the error. */
  children: (control: FieldControlProps) => ReactNode;
}

/** A label, a hint and an error around any control, for a control that is not an `Input`. */
export function Field({ label, hint, error, id, className, children }: FieldProps): ReactNode {
  const k = useKitClass('field');
  const auto = useId();
  const fieldId = id ?? auto;
  const describedBy = cx(hint && `${fieldId}-hint`, error && `${fieldId}-error`) || undefined;
  return (
    <div className={cx(k('root'), className)}>
      <label className={k('label')} htmlFor={fieldId}>
        {label}
      </label>
      {children({ id: fieldId, 'aria-describedby': describedBy, 'aria-invalid': error ? 'true' : undefined })}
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

export interface SearchOption extends SelectOption {
  /** More words that find the option, for example a code. */
  keywords?: readonly string[];
}

export interface SearchableSelectProps {
  label: string;
  options: readonly SearchOption[];
  /** The chosen value, or null. */
  value: string | null;
  onChange: (value: string) => void;
  placeholder?: string;
  /** The text of an empty result. */
  emptyText?: string;
  id?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * A combobox with a list box (WAI-ARIA combobox pattern): typing filters the options, the arrow
 * keys move the active option, Enter chooses it, and Escape closes the list. While the list is
 * closed, the field shows the label of the chosen option.
 */
export function SearchableSelect({ label, options, value, onChange, placeholder, emptyText, id, disabled, className }: SearchableSelectProps): ReactNode {
  const k = useKitClass('combobox');
  const auto = useId();
  const fieldId = id ?? auto;
  const listId = `${fieldId}-list`;
  const m = useKitMachine({ options, onChange }, (p) => new ComboboxMachine<SearchOption>(p));
  const { open, query, active } = m.state();
  const chosen = options.find((o) => o.value === value);
  const shown = m.shown();

  return (
    <div className={cx(k('root'), className)}>
      <label className={k('label')} htmlFor={fieldId}>
        {label}
      </label>
      <input
        id={fieldId}
        className={k('field')}
        role="combobox"
        aria-expanded={open ? 'true' : 'false'}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && shown[active] ? `${fieldId}-option-${active}` : undefined}
        autoComplete="off"
        disabled={disabled}
        placeholder={placeholder}
        value={open ? query : (chosen?.label ?? '')}
        onChange={(event) => m.type(event.target.value)}
        onClick={() => m.toggle()}
        onKeyDown={(event) => applyKey(event, m.key(event.key))}
        onBlur={() => m.close()}
      />
      <ul id={listId} role="listbox" aria-label={label} className={k('list')} hidden={!open}>
        {shown.map((option, i) => (
          <li
            key={option.value}
            id={`${fieldId}-option-${i}`}
            role="option"
            aria-selected={option.value === value ? 'true' : 'false'}
            aria-disabled={option.disabled ? 'true' : undefined}
            className={k('option', i === active && 'active')}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => m.choose(option)}
          >
            {option.label}
          </li>
        ))}
        {shown.length === 0 ? <li className={k('empty')}>{emptyText ?? 'No match'}</li> : null}
      </ul>
    </div>
  );
}

export interface MultiSelectProps {
  label: string;
  options: readonly SelectOption[];
  value: readonly string[];
  onChange: (value: string[]) => void;
  className?: string;
}

/** A filter of several values: a button that opens a list of check boxes. The button shows the count. */
export function MultiSelect({ label, options, value, onChange, className }: MultiSelectProps): ReactNode {
  const k = useKitClass('multi-select');
  const chosen = new Set(value);
  const flip = (option: string, on: boolean): void => {
    const next = new Set(chosen);
    if (on) next.add(option);
    else next.delete(option);
    onChange(options.map((o) => o.value).filter((v) => next.has(v)));
  };
  return (
    <Popover label={value.length > 0 ? `${label} (${value.length})` : label} title={label} className={cx(k('root'), className)} triggerClassName={k('trigger')}>
      <ul className={k('list')} aria-label={label}>
        {options.map((option) => (
          <li key={option.value} className={k('option')}>
            <Checkbox label={option.label} checked={chosen.has(option.value)} disabled={option.disabled} onChange={(event) => flip(option.value, event.target.checked)} />
          </li>
        ))}
      </ul>
    </Popover>
  );
}

export interface ChoiceItem {
  value: string;
  label: ReactNode;
  disabled?: boolean;
}

export interface ToggleGroupProps {
  /** The name of the group for assistive technology. */
  label: string;
  items: readonly ChoiceItem[];
  value: string;
  onChange: (value: string) => void;
  className?: string;
}

/** A row of buttons of which one is pressed (`aria-pressed`), for a view or a period choice. */
export function ToggleGroup({ label, items, value, onChange, className }: ToggleGroupProps): ReactNode {
  const k = useKitClass('toggle-group');
  return (
    <div role="group" aria-label={label} className={cx(k('root'), className)}>
      {items.map((item) => (
        <button
          key={item.value}
          type="button"
          className={k('item', item.value === value && 'on')}
          aria-pressed={item.value === value ? 'true' : 'false'}
          disabled={item.disabled}
          onClick={() => onChange(item.value)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

export interface RadioGroupProps {
  legend: ReactNode;
  items: readonly ChoiceItem[];
  value: string;
  onChange: (value: string) => void;
  /** The `name` of the radios. Default: a unique id. */
  name?: string;
  className?: string;
}

/** Native radios in a `fieldset` with a `legend`, so the arrow keys and the form work as the browser defines. */
export function RadioGroup({ legend, items, value, onChange, name, className }: RadioGroupProps): ReactNode {
  const k = useKitClass('radio-group');
  const auto = useId();
  return (
    <fieldset className={cx(k('root'), className)}>
      <legend className={k('legend')}>{legend}</legend>
      {items.map((item) => (
        <label key={item.value} className={k('item')}>
          <input
            type="radio"
            className={k('input')}
            name={name ?? auto}
            value={item.value}
            checked={item.value === value}
            disabled={item.disabled}
            onChange={() => onChange(item.value)}
          />
          <span className={k('label')}>{item.label}</span>
        </label>
      ))}
    </fieldset>
  );
}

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

export interface CopyButtonProps {
  text: string;
  /** The button label. Default "Copy". */
  label?: string | undefined;
  /** The label for 2 s after a copy. Default "Copied". */
  copiedLabel?: string | undefined;
  /** Writes the text. Default: `navigator.clipboard.writeText`. */
  copy?: (text: string) => Promise<void>;
  /** Called when the copy fails, for example to push an error toast. */
  onError?: (error: unknown) => void;
  className?: string;
}

/** A button that copies a text and says so for 2 s. Its click does not reach the parent elements. */
export function CopyButton({ text, label, copiedLabel, copy, onError, className }: CopyButtonProps): ReactNode {
  const k = useKitClass('copy-button');
  const m = useKitMachine({ text, copy, onError }, (p) => new CopyMachine(p));
  useEffect(() => () => m.stop(), [m]);
  const { copied } = m.state();
  return (
    <button
      type="button"
      className={cx(k('root', copied && 'copied'), className)}
      aria-live="polite"
      onClick={(event) => {
        // A copy never also acts on its parent, such as a table row that opens on click.
        event.stopPropagation();
        void m.copy();
      }}
    >
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      {copied ? (copiedLabel ?? 'Copied') : (label ?? 'Copy')}
    </button>
  );
}
