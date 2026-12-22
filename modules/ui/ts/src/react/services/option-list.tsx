/** @jsxImportSource react */
import Check from 'lucide-react/icons/check';
import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { type OptionRow, optionSections } from '../../services/option-rows.mts';
import { atListEnd, revealRow } from '../../services/select-dom.mts';
import { cx, useKitClass } from './context.tsx';
import { useLocale } from './facts.tsx';
import '../../services/kit-css/select.css';

/** One option of `Select`, `SearchableSelect` and `MultiSelect`. */
export interface SelectOption extends OptionRow {
  /** A small icon before the label. */
  icon?: ReactNode;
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
  className?: string;
  optionClass?: (active: boolean) => string;
}

/** The id of the option at `index` of the list `id`, for `aria-activedescendant`. */
export const optionId = (id: string, index: number): string => `${id}-option-${index}`;

function OptionBody({ option, on, boxes }: { option: SelectOption; on: boolean; boxes: boolean }): ReactNode {
  const k = useKitClass('option-list');
  const locale = useLocale();
  return (
    <>
      {boxes ? (
        <span className={k('box', on && 'on')} aria-hidden="true">
          {on ? <Check /> : null}
        </span>
      ) : null}
      {option.icon === undefined || option.icon === null ? null : (
        <span className={k('icon')} aria-hidden="true">
          {option.icon}
        </span>
      )}
      <span className={k('text')}>
        <span className={k('label')}>{option.label}</span>
        {option.note === undefined ? null : <span className={k('note')}>{option.note}</span>}
      </span>
      {option.count === undefined ? null : <span className={k('count')}>{option.count.toLocaleString(locale)}</span>}
      {on && !boxes ? <Check className={k('check')} aria-hidden="true" /> : null}
    </>
  );
}

function OptionItem({ list, option, index }: { list: OptionListProps; option: SelectOption; index: number }): ReactNode {
  const k = useKitClass('option-list');
  const { boxes = false } = list;
  const on = list.picked(option.value);
  const active = index === list.active;
  return (
    <div
      id={optionId(list.id, index)}
      role="option"
      aria-selected={on ? 'true' : 'false'}
      aria-disabled={option.disabled ? 'true' : undefined}
      className={cx(k('option', active && 'active', boxes && 'boxed'), list.optionClass?.(active))}
      onMouseMove={() => list.onHover(index)}
      onClick={() => list.onChoose(index)}
    >
      <OptionBody option={option} on={on} boxes={boxes} />
    </div>
  );
}

/** The list box of the three selects. The parent keeps the focus and names the active option. */
export function OptionList(props: OptionListProps): ReactNode {
  const { id, active, onEnd } = props;
  const k = useKitClass('option-list');
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (list.current) revealRow(list.current, document.getElementById(optionId(id, active)), { top: active === 0 });
  }, [id, active]);
  // A page that does not fill the list gives no scroll event, so the end is read after each render too.
  useLayoutEffect(() => {
    if (onEnd && list.current && atListEnd(list.current)) onEnd();
  });
  return (
    <div
      ref={list}
      id={id}
      role="listbox"
      aria-label={props.label}
      aria-labelledby={props.labelledBy}
      aria-multiselectable={props.multiple ? 'true' : undefined}
      className={cx(k('root'), props.className)}
      onScroll={(event) => {
        if (onEnd && atListEnd(event.currentTarget)) onEnd();
      }}
    >
      {optionSections(props.options, { anyRow: props.anyRow }).map((section) => (
        <div key={section.from} role={section.heading === undefined ? 'presentation' : 'group'} aria-label={section.heading} className={k('section')}>
          {section.heading === undefined ? null : (
            <div className={k('heading')} aria-hidden="true">
              {section.heading}
            </div>
          )}
          {section.rows.map((option, at) => (
            <OptionItem key={option.value} list={props} option={option} index={section.from + at} />
          ))}
        </div>
      ))}
    </div>
  );
}
