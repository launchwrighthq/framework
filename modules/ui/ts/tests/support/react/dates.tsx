/** @jsxImportSource react */
// The React twin of ../solid/dates.tsx: the same date cases under the same names.
import { type ReactNode, useState } from 'react';
import { Calendar, DateInput, type DateRangeValue, DateRangeFilter, type DaySpan, FactsProvider } from '../../../src/react/index.mts';
import { changes, type DateCase, FACTS, HALF_MONTH, PRESETS } from '../dates.mts';

function useLogged<T>(first: T): [T, (next: T) => void] {
  const [value, setValue] = useState(first);
  return [
    value,
    (next) => {
      changes.push(next);
      setValue(() => next);
    },
  ];
}

function Single(): ReactNode {
  const [day, setDay] = useLogged<string | null>('2026-12-15');
  return <Calendar label="Due" value={day} onChange={setDay} max="2026-12-28" />;
}

function Range(): ReactNode {
  const [span, setSpan] = useLogged<DaySpan | null>({ first: '2026-12-01', last: '2026-12-14' });
  return <Calendar mode="range" months={2} label="Period" value={span} onChange={setSpan} max="2026-12-22" />;
}

function Field({ time, disabled }: { time?: boolean; disabled?: boolean }): ReactNode {
  const [value, setValue] = useLogged<string | null>(time ? '2026-12-15T08:30:00.000Z' : '2026-12-15');
  return (
    <>
      <DateInput label="Due" hint="Type it or pick it." value={value} onChange={setValue} withTime={time} disabled={disabled} timeZone="Europe/Berlin" min="2026-01-01" />
      <button id="outside" onClick={() => setValue(null)}>
        Reset
      </button>
    </>
  );
}

function Filter(): ReactNode {
  const [value, setValue] = useLogged<DateRangeValue | null>(HALF_MONTH);
  return <DateRangeFilter label="Created" presets={PRESETS} value={value} onChange={setValue} timeZone="Europe/Berlin" />;
}

const CASES: Record<DateCase, () => ReactNode> = {
  single: () => <Single />,
  range: () => <Range />,
  input: () => <Field />,
  time: () => <Field time />,
  disabled: () => <Field disabled />,
  filter: () => <Filter />,
};

export function ReactDates({ name }: { name: DateCase }): ReactNode {
  return (
    <FactsProvider facts={FACTS} locale="en-GB" live={false}>
      {CASES[name]()}
    </FactsProvider>
  );
}
