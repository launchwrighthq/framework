// The calendar names and the first weekday over several locales.
import { describe, expect, it } from 'vitest';
import { calendarNames, regionWeekStart, weekStartOf } from '../../../src/services/calendar-names.mts';

describe('calendarNames', () => {
  it.each([
    ['en-GB', 1, 'Mo Tu We Th Fr Sa Su', 'December 2026', 'Tuesday 15 December 2026'],
    ['en-US', 7, 'Su Mo Tu We Th Fr Sa', 'December 2026', 'Tuesday, December 15, 2026'],
    ['de-DE', 1, 'Mo Di Mi Do Fr Sa So', 'Dezember 2026', 'Dienstag, 15. Dezember 2026'],
    ['ar-EG', 6, 'س ح ن ث ر خ ج', 'ديسمبر 2026', 'الثلاثاء، 15 ديسمبر 2026'],
    ['ja-JP', 7, '日 月 火 水 木 金 土', '2026年12月', '2026年12月15日火曜日'],
    // Two letters repeat here, so the short names stay.
    ['pt-BR', 7, 'dom seg ter qua qui sex sáb', 'dezembro de 2026', 'terça-feira, 15 de dezembro de 2026'],
  ])('gives the week, the month and the day of %s', (locale, weekStart, heads, title, label) => {
    const names = calendarNames(locale);
    expect(names.weekStart).toBe(weekStart);
    expect(names.weekdays.map((day) => day.short).join(' ')).toBe(heads);
    expect(names.monthTitle('2026-12-01')).toBe(title);
    // CLDR versions differ in the comma after the English weekday.
    expect(names.dayLabel('2026-12-15').replace('Tuesday,', 'Tuesday')).toBe(label.replace('Tuesday,', 'Tuesday'));
  });

  it('keeps the Gregorian year in a locale with another calendar', () => {
    expect(calendarNames('th-TH').monthTitle('2026-12-01')).toContain('2026');
    expect(calendarNames('fa-IR').monthTitle('2026-12-01')).toContain('2026');
  });
});

describe('weekStartOf', () => {
  it('equals the region table that a runtime without week data uses', () => {
    const regions = ['US', 'GB', 'DE', 'FR', 'BR', 'PT', 'JP', 'IL', 'EG', 'SA', 'IN', 'MV', 'AU', 'RU', 'CA', 'MX', 'ZA', 'CH'];
    expect(regions.filter((region) => weekStartOf(`en-${region}`) !== regionWeekStart(region))).toEqual([]);
  });
});
