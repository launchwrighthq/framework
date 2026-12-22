// The filters of the grid toolbar that open a panel under their trigger: several choices, a range
// of numbers, and yes or no. The trigger shows the name of the filter and its value.
import { Button, Checkbox, Input, Popover, RadioGroup, useLocale } from '@launchwrighthq/ui/react';
import { type KeyboardEvent, type ReactNode, useRef, useState } from 'react';
import { type FilterPatch, multiValues, numberRangePatch, numberText, rangeKeysOf } from './grid-filter-values.mts';
import { selectionLabel } from './grid-selection.tsx';
import type { GridFilter } from './grid-types.mts';
import type { Translate } from './i18n.mts';
import { Icon } from './icons.tsx';
import './css/grid.css';

export interface FilterPanelProps {
  filter: GridFilter;
  /** The value on the trigger, or null for a filter that is not set. */
  word: string | null;
  values: Readonly<Record<string, string>>;
  t: Translate;
  onChange: (patch: FilterPatch) => void;
}

interface PanelProps {
  label: string;
  word: string | null;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode | ((close: () => void) => ReactNode);
}

function FilterPanel({ label, word, children, ...open }: PanelProps): ReactNode {
  return (
    <Popover
      {...open}
      className="lw-console-filter lw-console-filter-panel"
      triggerClassName="lw-console-filter-trigger"
      title={label}
      label={
        <>
          <span className="lw-console-filter-name" data-set={word === null ? undefined : 'true'}>
            {label}
          </span>
          {word === null ? null : <> {<span className="lw-console-filter-value">{word}</span>}</>}
          <Icon name="chevron-down" size={16} />
        </>
      }
    >
      {children}
    </Popover>
  );
}

/** A check box per choice with its count. Each click changes the filter, and "Clear" takes every choice away. */
export function MultiFilter({ filter, word, values, t, onChange }: FilterPanelProps): ReactNode {
  const locale = useLocale();
  const chosen = multiValues(values[filter.key]);
  const options = filter.options ?? [];
  const write = (next: readonly string[]): void => onChange({ [filter.key]: next.join(',') });
  // A value of the URL that no option names keeps its place, so a click on another choice does not drop it.
  const unknown = chosen.filter((value) => !options.some((option) => option.value === value));
  const flip = (value: string, on: boolean): void =>
    write([...options.map((option) => option.value).filter((other) => (other === value ? on : chosen.includes(other))), ...unknown]);
  return (
    <FilterPanel label={filter.label} word={word}>
      <div className="lw-console-filter-choices" role="group" aria-label={filter.label}>
        {options.map((option) => (
          <Checkbox
            key={option.value}
            disabled={option.disabled}
            checked={chosen.includes(option.value)}
            onChange={(event) => flip(option.value, event.target.checked)}
            label={
              <>
                <span>{option.label}</span>
                {option.count === undefined ? null : <span className="lw-console-filter-count">{numberText(String(option.count), locale)}</span>}
              </>
            }
          />
        ))}
      </div>
      <div className="lw-console-filter-foot">
        <span>{selectionLabel(t, 'console.grid.selected', { count: chosen.length })}</span>
        <Button variant="link" size="sm" disabled={chosen.length === 0} onClick={() => write([])}>
          {t('console.grid.clearFilter')}
        </Button>
      </div>
    </FilterPanel>
  );
}

/** Any, yes or no. "Any" takes the filter away. */
export function BooleanFilter({ filter, word, values, t, onChange }: FilterPanelProps): ReactNode {
  return (
    <FilterPanel label={filter.label} word={word}>
      <RadioGroup
        className="lw-console-filter-radios"
        legend={filter.label}
        value={values[filter.key] ?? ''}
        onChange={(value) => onChange({ [filter.key]: value })}
        items={[
          { value: '', label: t('console.grid.any') },
          { value: 'true', label: t('console.cell.yes') },
          { value: 'false', label: t('console.cell.no') },
        ]}
      />
    </FilterPanel>
  );
}

/**
 * Two numbers, where an empty end is no limit. Enter and a press outside write the range, and Escape
 * keeps the old one. A first end above the last shows an error and writes nothing.
 */
export function NumberRangeFilter({ filter, word, values, t, onChange }: FilterPanelProps): ReactNode {
  const keys = rangeKeysOf(filter.key);
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [wrong, setWrong] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  /** Escape closes the panel through the same call as a press outside, so the key leaves a mark. */
  const escaped = useRef(false);
  const show = (): void => {
    setFrom(values[keys.from] ?? '');
    setTo(values[keys.to] ?? '');
    setWrong(false);
    escaped.current = false;
    setOpen(true);
  };
  const write = (): boolean => {
    const patch = numberRangePatch(filter, from, to);
    if (patch !== null) onChange(patch);
    return patch !== null;
  };
  const leave = (): void => {
    if (!escaped.current) write();
    setOpen(false);
  };
  const focusTrigger = (): void => root.current?.querySelector<HTMLElement>('[aria-haspopup="dialog"]')?.focus();
  const onEnter = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (!write()) {
      setWrong(true);
      return;
    }
    setOpen(false);
    focusTrigger();
  };
  const field = (label: string, value: string, set: (value: string) => void): ReactNode => (
    <Input
      label={label}
      type="number"
      size="sm"
      value={value}
      min={filter.min}
      max={filter.max}
      step="any"
      placeholder={t('console.grid.noLimit')}
      aria-invalid={wrong || undefined}
      onKeyDown={onEnter}
      onChange={(event) => {
        set(event.target.value);
        setWrong(false);
      }}
    />
  );
  return (
    <span ref={root} className="lw-console-filter" onKeyDownCapture={(event) => (escaped.current = event.key === 'Escape')}>
      <FilterPanel label={filter.label} word={word} open={open} onOpenChange={(next) => (next ? show() : leave())}>
        <div className="lw-console-filter-ends">
          {field(t('console.grid.from'), from, setFrom)}
          {field(t('console.grid.to'), to, setTo)}
          {wrong ? (
            <p className="lw-console-filter-error" role="alert">
              {t('console.grid.rangeOrder')}
            </p>
          ) : filter.hint === undefined ? null : (
            <p>{filter.hint}</p>
          )}
        </div>
        <div className="lw-console-filter-foot">
          <Button
            variant="link"
            size="sm"
            disabled={from === '' && to === ''}
            onClick={() => {
              setFrom('');
              setTo('');
              setWrong(false);
              onChange({ [keys.from]: '', [keys.to]: '' });
            }}
          >
            {t('console.grid.clearFilter')}
          </Button>
          <span>{t('console.grid.enterApplies')}</span>
        </div>
      </FilterPanel>
    </span>
  );
}
