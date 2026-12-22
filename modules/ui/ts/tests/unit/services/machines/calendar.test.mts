// The calendar machine alone: the keyboard, the pick of a day and of a range, and the months on screen.
import { describe, expect, it } from 'vitest';
import type { DaySpan } from '../../../../src/services/calendar-days.mts';
import { CalendarMachine, type CalendarMachineProps } from '../../../../src/services/machines/calendar.mts';

function calendar(over: Partial<CalendarMachineProps> = {}): { m: CalendarMachine; props: CalendarMachineProps; picks: DaySpan[] } {
  const picks: DaySpan[] = [];
  const props: CalendarMachineProps = {
    mode: 'single',
    span: { first: '2026-12-16', last: '2026-12-16' },
    onSpan: (span) => {
      picks.push(span);
      props.span = span;
    },
    today: '2026-12-22',
    weekStart: 1,
    months: 1,
    ...over,
  };
  return { m: new CalendarMachine(() => props), props, picks };
}

const press = (m: CalendarMachine, key: string, shiftKey = false): string => {
  m.press({ key, shiftKey });
  return m.state().focus;
};

describe('CalendarMachine keyboard', () => {
  // 16 December 2026 is a Wednesday.
  it.each([
    ['ArrowLeft', false, '2026-12-15'],
    ['ArrowRight', false, '2026-12-17'],
    ['ArrowUp', false, '2026-12-09'],
    ['ArrowDown', false, '2026-12-23'],
    ['Home', false, '2026-12-14'],
    ['End', false, '2026-12-20'],
    ['PageUp', false, '2026-11-16'],
    ['PageDown', false, '2027-01-16'],
    ['PageUp', true, '2025-12-16'],
    ['PageDown', true, '2027-12-16'],
  ])('%s with shift %s moves to %s and shows its month', (key, shift, day) => {
    const { m, picks } = calendar();
    expect(press(m, key, shift)).toBe(day);
    expect(m.months()).toEqual([`${day.slice(0, 8)}01`]);
    expect(picks).toEqual([]);
  });

  it('counts the ends of the week from the first weekday of the locale', () => {
    const { m } = calendar({ weekStart: 7 });
    expect([press(m, 'Home'), press(m, 'End')]).toEqual(['2026-12-13', '2026-12-19']);
  });

  it('stops at the first and the last allowed day', () => {
    const { m } = calendar({ min: '2026-12-14', max: '2026-12-18' });
    expect([press(m, 'PageUp'), press(m, 'ArrowLeft'), press(m, 'ArrowDown'), press(m, 'ArrowRight')]).toEqual(['2026-12-14', '2026-12-14', '2026-12-18', '2026-12-18']);
  });

  it('picks the focused day with Enter and Space, and leaves another key to the page', () => {
    const { m, picks } = calendar();
    press(m, 'ArrowRight');
    press(m, 'Enter');
    press(m, 'ArrowRight');
    press(m, ' ');
    expect(picks.map((span) => span.first)).toEqual(['2026-12-17', '2026-12-18']);
    expect(m.press({ key: 'Escape', shiftKey: false })).toBe('ignored');
  });
});

describe('CalendarMachine range', () => {
  it('gives one day on the first pick and the days between in either direction on the second', () => {
    const { m, picks } = calendar({ mode: 'range', span: null });
    m.choose('2026-12-14');
    m.choose('2026-12-01');
    m.choose('2026-12-20');
    expect(picks).toEqual([
      { first: '2026-12-14', last: '2026-12-14' },
      { first: '2026-12-01', last: '2026-12-14' },
      { first: '2026-12-20', last: '2026-12-20' },
    ]);
  });

  it('shows the days up to the pointer or the focus while the second end is open', () => {
    const { m } = calendar({ mode: 'range', span: null });
    m.hover('2026-12-05');
    expect(m.span()).toBeNull();
    m.choose('2026-12-14');
    m.hover('2026-12-10');
    expect(m.span()).toEqual({ first: '2026-12-10', last: '2026-12-14' });
    m.hover(null);
    expect(m.span()).toEqual({ first: '2026-12-14', last: '2026-12-14' });
    press(m, 'ArrowDown');
    expect(m.span()).toEqual({ first: '2026-12-14', last: '2026-12-21' });
  });

  it('refuses a day outside the allowed days', () => {
    const { m, picks } = calendar({ mode: 'range', max: '2026-12-22' });
    m.choose('2026-12-23');
    expect(picks).toEqual([]);
    expect(m.day('2026-12-23').disabled).toBe(true);
  });

  it('drops the open end when the parent sets other days', () => {
    const { m, props } = calendar({ mode: 'range', span: null });
    m.choose('2026-12-14');
    props.span = { first: '2026-10-01', last: '2026-10-31' };
    m.follow(props.span);
    expect([m.state().anchor, m.state().focus, m.months()[0]]).toEqual([null, '2026-10-31', '2026-10-01']);
  });
});

describe('CalendarMachine months', () => {
  it('ends two months at the month of the last allowed day', () => {
    const { m } = calendar({ mode: 'range', months: 2, span: { first: '2026-12-01', last: '2026-12-14' }, max: '2026-12-22' });
    expect(m.months()).toEqual(['2026-11-01', '2026-12-01']);
    expect([m.canTurn(-1), m.canTurn(1)]).toEqual([true, false]);
  });

  it('shows the last day of a range that is longer than the screen', () => {
    const { m } = calendar({ mode: 'range', months: 2, span: { first: '2026-09-24', last: '2026-12-22' } });
    expect(m.months()).toEqual(['2026-11-01', '2026-12-01']);
  });

  it('turns one month and keeps the focused day on screen', () => {
    const { m } = calendar({ months: 2 });
    m.turn(1);
    expect([m.months(), m.state().focus]).toEqual([['2027-01-01', '2027-02-01'], '2027-01-16']);
    m.turn(-1);
    expect([m.months(), m.state().focus]).toEqual([['2026-12-01', '2027-01-01'], '2027-01-16']);
  });

  it('has exactly one day that Tab reaches, also when the second month goes', () => {
    const { m, props } = calendar({ months: 2, span: { first: '2026-12-16', last: '2026-12-16' } });
    press(m, 'PageDown');
    props.months = 1;
    expect(m.months()).toEqual(['2027-01-01']);
    expect(m.day('2027-01-16').tabbable).toBe(true);
  });
});
