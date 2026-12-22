/** @jsxImportSource solid-js */
// The date cases of the Solid kit. The React twin is ../react/dates.tsx.
import { type Accessor, createSignal, type JSX } from 'solid-js';
import { Calendar, DateInput, type DateRangeValue, DateRangeFilter, type DaySpan, FactsProvider } from '../../../src/solid/index.mts';
import { changes, type DateCase, FACTS, HALF_MONTH, PRESETS } from '../dates.mts';

function logged<T>(first: T): [Accessor<T>, (next: T) => void] {
  const [value, setValue] = createSignal<T>(first);
  return [
    value,
    (next) => {
      changes.push(next);
      setValue(() => next);
    },
  ];
}

function Single(): JSX.Element {
  const [day, setDay] = logged<string | null>('2026-12-15');
  return <Calendar label="Due" value={day()} onChange={setDay} max="2026-12-28" />;
}

function Range(): JSX.Element {
  const [span, setSpan] = logged<DaySpan | null>({ first: '2026-12-01', last: '2026-12-14' });
  return <Calendar mode="range" months={2} label="Period" value={span()} onChange={setSpan} max="2026-12-22" />;
}

function Field(props: { time?: boolean; disabled?: boolean }): JSX.Element {
  const [value, setValue] = logged<string | null>(props.time ? '2026-12-15T08:30:00.000Z' : '2026-12-15');
  return (
    <>
      <DateInput label="Due" hint="Type it or pick it." value={value()} onChange={setValue} withTime={props.time} disabled={props.disabled} timeZone="Europe/Berlin" min="2026-01-01" />
      <button id="outside" onClick={() => setValue(null)}>
        Reset
      </button>
    </>
  );
}

function Filter(): JSX.Element {
  const [value, setValue] = logged<DateRangeValue | null>(HALF_MONTH);
  return <DateRangeFilter label="Created" presets={PRESETS} value={value()} onChange={setValue} timeZone="Europe/Berlin" />;
}

const CASES: Record<DateCase, () => JSX.Element> = {
  single: () => <Single />,
  range: () => <Range />,
  input: () => <Field />,
  time: () => <Field time />,
  disabled: () => <Field disabled />,
  filter: () => <Filter />,
};

export function SolidDates(props: { name: DateCase }): JSX.Element {
  return (
    <FactsProvider facts={FACTS} locale="en-GB" live={false}>
      {CASES[props.name]()}
    </FactsProvider>
  );
}
