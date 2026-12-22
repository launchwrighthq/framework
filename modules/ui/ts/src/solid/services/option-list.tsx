/** @jsxImportSource solid-js */
import Check from 'lucide-solid/icons/check';
import { createEffect, Index, Show, type JSX } from 'solid-js';
import { type OptionRow, optionSections } from '../../services/option-rows.mts';
import { atListEnd, revealRow } from '../../services/select-dom.mts';
import { cx, useKitClass } from './context.tsx';
import { useLocale } from './facts.tsx';
import '../../services/kit-css/select.css';

/** One option of `Select`, `SearchableSelect` and `MultiSelect`. */
export interface SelectOption extends OptionRow {
  /** A small icon before the label. */
  icon?: JSX.Element;
  /** A second line in grey under the label. */
  note?: string;
  /** How many items have this value, at the end of the row. */
  count?: number;
}

export interface OptionListProps {
  id: string;
  label?: string;
  /** Names the list when its label is not text. */
  labelledBy?: string;
  options: readonly SelectOption[];
  active: number;
  picked: (value: string) => boolean;
  onChoose: (index: number) => void;
  onHover: (index: number) => void;
  /** The end of the list shows. */
  onEnd?: (() => void) | undefined;
  /** The first option stands apart: it clears the choice. */
  anyRow?: boolean;
  multiple?: boolean;
  /** Draws a check box before each option in place of the check after it. */
  boxes?: boolean;
  class?: string;
  optionClass?: (active: boolean) => string;
}

/** The id of the option at `index` of the list `id`, for `aria-activedescendant`. */
export const optionId = (id: string, index: number): string => `${id}-option-${index}`;

function OptionBody(props: { option: SelectOption; on: boolean; boxes: boolean }): JSX.Element {
  const k = useKitClass('option-list');
  const locale = useLocale();
  return (
    <>
      <Show when={props.boxes}>
        <span class={k('box', props.on && 'on')} aria-hidden="true">
          <Show when={props.on}>
            <Check />
          </Show>
        </span>
      </Show>
      <Show when={props.option.icon}>
        <span class={k('icon')} aria-hidden="true">
          {props.option.icon}
        </span>
      </Show>
      <span class={k('text')}>
        <span class={k('label')}>{props.option.label}</span>
        <Show when={props.option.note !== undefined}>
          <span class={k('note')}>{props.option.note}</span>
        </Show>
      </span>
      <Show when={props.option.count !== undefined}>
        <span class={k('count')}>{props.option.count?.toLocaleString(locale)}</span>
      </Show>
      <Show when={props.on && !props.boxes}>
        <Check class={k('check')} aria-hidden="true" />
      </Show>
    </>
  );
}

function OptionItem(props: { list: OptionListProps; option: SelectOption; index: number }): JSX.Element {
  const k = useKitClass('option-list');
  const on = (): boolean => props.list.picked(props.option.value);
  const active = (): boolean => props.index === props.list.active;
  const boxes = (): boolean => props.list.boxes ?? false;
  return (
    <div
      id={optionId(props.list.id, props.index)}
      role="option"
      aria-selected={on() ? 'true' : 'false'}
      aria-disabled={props.option.disabled ? 'true' : undefined}
      class={cx(k('option', active() && 'active', boxes() && 'boxed'), props.list.optionClass?.(active()))}
      onMouseMove={() => props.list.onHover(props.index)}
      onClick={() => props.list.onChoose(props.index)}
    >
      <OptionBody option={props.option} on={on()} boxes={boxes()} />
    </div>
  );
}

/** The list box of the three selects. The parent keeps the focus and names the active option. */
export function OptionList(props: OptionListProps): JSX.Element {
  const k = useKitClass('option-list');
  let list: HTMLDivElement | undefined;
  createEffect(() => {
    if (list) revealRow(list, document.getElementById(optionId(props.id, props.active)), { top: props.active === 0 });
  });
  // A page that does not fill the list gives no scroll event, so the end is read after each change too.
  createEffect(() => {
    const end = props.options.length > 0 ? props.onEnd : undefined;
    if (end && list && atListEnd(list)) end();
  });
  return (
    <div
      ref={list}
      id={props.id}
      role="listbox"
      aria-label={props.label}
      aria-labelledby={props.labelledBy}
      aria-multiselectable={props.multiple ? 'true' : undefined}
      class={cx(k('root'), props.class)}
      onScroll={(event) => {
        if (props.onEnd && atListEnd(event.currentTarget)) props.onEnd();
      }}
    >
      {/* By place, so an added page keeps the rows before it and the scroll. */}
      <Index each={optionSections(props.options, { anyRow: props.anyRow })}>
        {(section) => (
          <div role={section().heading === undefined ? 'presentation' : 'group'} aria-label={section().heading} class={k('section')}>
            <Show when={section().heading !== undefined}>
              <div class={k('heading')} aria-hidden="true">
                {section().heading}
              </div>
            </Show>
            <Index each={section().rows}>{(option, at) => <OptionItem list={props} option={option()} index={section().from + at} />}</Index>
          </div>
        )}
      </Index>
    </div>
  );
}
