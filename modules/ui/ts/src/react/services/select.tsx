/** @jsxImportSource react */
import ChevronsUpDown from 'lucide-react/icons/chevrons-up-down';
import { type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, type RefObject, type SelectHTMLAttributes, useEffect, useId, useLayoutEffect, useRef } from 'react';
import { ListboxMachine } from '../../services/machines/listbox.mts';
import { applyKey } from '../../services/machines/machine.mts';
import { type OptionSection, optionSections } from '../../services/option-rows.mts';
import { placePanel } from '../../services/placement.mts';
import { keepFocus, onPressOutside, pickNative } from '../../services/select-dom.mts';
import { cx, useKitClass } from './context.tsx';
import { useKitMachine } from './machine.mts';
import { optionId, OptionList, type SelectOption } from './option-list.tsx';
import '../../services/kit-css/select.css';

export type { SelectOption } from './option-list.tsx';

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: ReactNode;
  options: SelectOption[];
  /** Keeps the label for a screen reader only, such as in a toolbar. */
  labelHidden?: boolean;
  /** A first row with the value `''` that clears the choice, such as "Any status". The closed select shows it in grey. */
  anyLabel?: string | undefined;
  /** A first, disabled option shown while nothing is chosen. The open list leaves it out. */
  placeholder?: string;
  /** An error message. It sets `aria-invalid` and is announced. */
  error?: string | undefined;
}

type SelectAttributes = SelectHTMLAttributes<HTMLSelectElement>;

/** The select of a root, read at the moment of use, so a `ref` of the caller stays free. */
const selectOf = (root: RefObject<HTMLElement | null>): HTMLSelectElement | null => root.current?.querySelector('select') ?? null;

/** The list box state of a native select, and the handlers that open it in place of the list of the browser. */
function useListbox(rest: SelectAttributes, rows: readonly SelectOption[]) {
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const touch = useRef(false);
  const m = useKitMachine(rows, (latest) => {
    const pick = (value: string): void => {
      const select = selectOf(root);
      if (select) pickNative(select, value);
    };
    return new ListboxMachine(() => ({ rows: latest(), read: () => selectOf(root)?.value ?? '', pick }));
  });
  const { open } = m.state();
  useLayoutEffect(() => {
    const select = selectOf(root);
    return open && select && panel.current ? placePanel(select, panel.current, { matchWidth: true }) : undefined;
  }, [open]);
  useEffect(() => (open && root.current ? onPressOutside(root.current, () => m.close()) : undefined), [open, m]);
  const handlers = {
    onPointerDown: (event: PointerEvent<HTMLSelectElement>) => {
      rest.onPointerDown?.(event);
      touch.current = event.pointerType === 'touch';
    },
    // The browser opens its own list on this event, so only a stop here keeps it closed.
    onMouseDown: (event: MouseEvent<HTMLSelectElement>) => {
      rest.onMouseDown?.(event);
      if (event.defaultPrevented || event.button !== 0) return;
      event.preventDefault();
      // On a phone the focus of a select opens the picker of the system.
      if (!touch.current) event.currentTarget.focus();
      m.toggle();
    },
    onKeyDown: (event: KeyboardEvent<HTMLSelectElement>) => {
      rest.onKeyDown?.(event);
      if (!event.defaultPrevented) applyKey(event, m.press(event));
    },
    onBlur: (event: FocusEvent<HTMLSelectElement>) => {
      rest.onBlur?.(event);
      m.close();
    },
  };
  return { root, panel, m, handlers };
}

function NativeOption({ option }: { option: SelectOption }): ReactNode {
  return (
    <option value={option.value} disabled={option.disabled}>
      {option.label}
    </option>
  );
}

function NativeSection({ section }: { section: OptionSection<SelectOption> }): ReactNode {
  const rows = section.rows.map((option) => <NativeOption key={option.value} option={option} />);
  return section.heading === undefined ? rows : <optgroup label={section.heading}>{rows}</optgroup>;
}

/**
 * A native select that opens an own list with groups, icons and notes. The native element keeps
 * the value, the focus and the name, so a form, a reset and `onChange` with `event.target.value`
 * work as on any select. With `multiple` or `size` it stays the plain list of the browser.
 */
export function Select({ label, labelHidden, options, anyLabel, placeholder, error, id, className, ...rest }: SelectProps): ReactNode {
  const k = useKitClass('select');
  const list = useKitClass('option-list');
  const auto = useId();
  const fieldId = id ?? auto;
  const listId = `${fieldId}-list`;
  const plain = Boolean(rest.multiple || rest.size);
  const rows = anyLabel === undefined ? options : [{ value: '', label: anyLabel }, ...options];
  const { root, panel, m, handlers } = useListbox(rest, rows);
  const { open, active, chosen } = m.state();
  const combobox = plain
    ? {}
    : { ...handlers, 'aria-expanded': open, 'aria-controls': open ? listId : undefined, 'aria-activedescendant': open && rows[active] ? optionId(listId, active) : undefined };
  return (
    <div ref={root} className={cx(k('root'), className)}>
      <label id={`${fieldId}-label`} className={k('label', labelHidden && 'hidden')} htmlFor={fieldId}>
        {label}
      </label>
      <span className={k('control')}>
        <select {...rest} {...combobox} id={fieldId} className={k('field')} aria-invalid={error ? 'true' : undefined} aria-describedby={error ? `${fieldId}-error` : undefined}>
          {placeholder ? (
            <option value="" disabled data-empty="">
              {placeholder}
            </option>
          ) : null}
          {anyLabel === undefined ? null : (
            <option value="" data-empty="">
              {anyLabel}
            </option>
          )}
          {optionSections(options).map((section) => (
            <NativeSection key={section.from} section={section} />
          ))}
        </select>
        {plain ? null : <ChevronsUpDown className={k('chevron')} aria-hidden="true" />}
      </span>
      {error ? (
        <p id={`${fieldId}-error`} className={k('error')} role="alert">
          {error}
        </p>
      ) : null}
      {open ? (
        <div ref={panel} className={list('panel')} onMouseDown={keepFocus}>
          <OptionList
            id={listId}
            labelledBy={`${fieldId}-label`}
            options={rows}
            anyRow={anyLabel !== undefined}
            active={active}
            picked={(value) => value === chosen}
            onChoose={(index) => m.choose(index)}
            onHover={(index) => m.hover(index)}
          />
        </div>
      ) : null}
    </div>
  );
}
