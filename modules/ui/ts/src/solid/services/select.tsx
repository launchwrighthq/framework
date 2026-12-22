/** @jsxImportSource solid-js */
import ChevronsUpDown from 'lucide-solid/icons/chevrons-up-down';
import { createEffect, createUniqueId, For, onCleanup, Show, splitProps, type JSX } from 'solid-js';
import { ListboxMachine } from '../../services/machines/listbox.mts';
import { applyKey } from '../../services/machines/machine.mts';
import { optionSections } from '../../services/option-rows.mts';
import { placePanel } from '../../services/placement.mts';
import { keepFocus, onPressOutside, pickNative } from '../../services/select-dom.mts';
import { cx, useKitClass } from './context.tsx';
import { bindKitMachine } from './machine.mts';
import { optionId, OptionList, type SelectOption } from './option-list.tsx';
import '../../services/kit-css/select.css';

export type { SelectOption } from './option-list.tsx';

export interface SelectProps extends JSX.SelectHTMLAttributes<HTMLSelectElement> {
  label: JSX.Element;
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

type SelectAttributes = JSX.SelectHTMLAttributes<HTMLSelectElement>;
type SelectEvent<E extends Event> = E & { currentTarget: HTMLSelectElement; target: Element };

/** Calls a handler of the caller, which Solid takes as a function or as a function with its data. */
function callOwn<E extends Event>(handler: JSX.EventHandlerUnion<HTMLSelectElement, E> | undefined, event: SelectEvent<E>): void {
  if (typeof handler === 'function') handler(event);
  else if (handler) handler[0](handler[1], event);
}

/** The list box state of a native select, and the handlers that open it in place of the list of the browser. */
function createListbox(rest: SelectAttributes, rows: () => readonly SelectOption[], plain: () => boolean) {
  const at: { root?: HTMLDivElement; panel?: HTMLDivElement } = {};
  let touch = false;
  const select = (): HTMLSelectElement | null => at.root?.querySelector('select') ?? null;
  const pick = (value: string): void => {
    const field = select();
    if (field) pickNative(field, value);
  };
  const m = new ListboxMachine(() => ({ rows: rows(), read: () => select()?.value ?? '', pick }));
  const state = bindKitMachine(m);
  const open = (): boolean => state().open;
  // The browser drops a value that has no option yet, so the value is set again after each change of the options.
  createEffect(() => {
    const value = rest.value;
    const known = rows().some((row) => row.value === value);
    const field = select();
    if (field && !plain() && known) field.value = String(value);
  });
  createEffect(() => {
    const field = select();
    if (open() && field && at.panel) onCleanup(placePanel(field, at.panel, { matchWidth: true }));
  });
  createEffect(() => {
    if (open() && at.root) onCleanup(onPressOutside(at.root, () => m.close()));
  });
  const handlers = {
    onPointerDown: (event: SelectEvent<PointerEvent>) => {
      callOwn(rest.onPointerDown, event);
      touch = event.pointerType === 'touch';
    },
    // The browser opens its own list on this event, so only a stop here keeps it closed.
    onMouseDown: (event: SelectEvent<MouseEvent>) => {
      callOwn(rest.onMouseDown, event);
      if (plain() || event.defaultPrevented || event.button !== 0) return;
      event.preventDefault();
      // On a phone the focus of a select opens the picker of the system.
      if (!touch) event.currentTarget.focus();
      m.toggle();
    },
    onKeyDown: (event: SelectEvent<KeyboardEvent>) => {
      callOwn(rest.onKeyDown, event);
      if (!plain() && !event.defaultPrevented) applyKey(event, m.press(event));
    },
    onBlur: (event: SelectEvent<FocusEvent>) => {
      callOwn(rest.onBlur as JSX.EventHandlerUnion<HTMLSelectElement, FocusEvent> | undefined, event);
      m.close();
    },
  };
  return { at, m, state, open, handlers };
}

function NativeRows(props: { rows: readonly SelectOption[] }): JSX.Element {
  return (
    <For each={props.rows}>
      {(option) => (
        <option value={option.value} disabled={option.disabled}>
          {option.label}
        </option>
      )}
    </For>
  );
}

/**
 * A native select that opens an own list with groups, icons and notes. The native element keeps
 * the value, the focus and the name, so a form, a reset and `onChange` with `event.target.value`
 * work as on any select. With `multiple` or `size` it stays the plain list of the browser.
 */
export function Select(props: SelectProps): JSX.Element {
  const k = useKitClass('select');
  const list = useKitClass('option-list');
  const [local, rest] = splitProps(props, ['label', 'labelHidden', 'options', 'anyLabel', 'placeholder', 'error', 'id', 'class']);
  const id = local.id ?? createUniqueId();
  const listId = `${id}-list`;
  const plain = (): boolean => Boolean(rest.multiple || rest.size);
  const rows = (): readonly SelectOption[] => (local.anyLabel === undefined ? local.options : [{ value: '', label: local.anyLabel }, ...local.options]);
  const { at, m, state, open, handlers } = createListbox(rest, rows, plain);
  return (
    <div ref={(el) => (at.root = el)} class={cx(k('root'), local.class)}>
      <label id={`${id}-label`} class={k('label', local.labelHidden && 'hidden')} for={id}>
        {local.label}
      </label>
      <span class={k('control')}>
        <select
          {...rest}
          {...handlers}
          id={id}
          class={k('field')}
          aria-expanded={plain() ? undefined : open() ? 'true' : 'false'}
          aria-controls={open() ? listId : undefined}
          aria-activedescendant={open() && rows()[state().active] ? optionId(listId, state().active) : undefined}
          aria-invalid={local.error ? 'true' : undefined}
          aria-describedby={local.error ? `${id}-error` : undefined}
        >
          <Show when={local.placeholder}>
            <option value="" disabled data-empty="">
              {local.placeholder}
            </option>
          </Show>
          <Show when={local.anyLabel !== undefined}>
            <option value="" data-empty="">
              {local.anyLabel}
            </option>
          </Show>
          <For each={optionSections(local.options)}>
            {(section) => (
              <Show when={section.heading !== undefined} fallback={<NativeRows rows={section.rows} />}>
                <optgroup label={section.heading ?? ''}>
                  <NativeRows rows={section.rows} />
                </optgroup>
              </Show>
            )}
          </For>
        </select>
        <Show when={!plain()}>
          <ChevronsUpDown class={k('chevron')} aria-hidden="true" />
        </Show>
      </span>
      <Show when={local.error}>
        <p id={`${id}-error`} class={k('error')} role="alert">
          {local.error}
        </p>
      </Show>
      <Show when={open()}>
        <div ref={(el) => (at.panel = el)} class={list('panel')} onMouseDown={keepFocus}>
          <OptionList
            id={listId}
            labelledBy={`${id}-label`}
            options={rows()}
            anyRow={local.anyLabel !== undefined}
            active={state().active}
            picked={(value) => value === state().chosen}
            onChoose={(index) => m.choose(index)}
            onHover={(index) => m.hover(index)}
          />
        </div>
      </Show>
    </div>
  );
}
