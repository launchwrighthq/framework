// The text of a date in the shape of a locale, and the parser of a typed date.
import { describe, expect, it } from 'vitest';
import { makeDay } from '../../../src/services/calendar-days.mts';
import { dateShape, faultText, formatDay, parseDateText, spanTexts } from '../../../src/services/date-text.mts';
import { DATE_WORDS } from '../../../src/services/date-words.mts';

const LOCALES = 'en-US en-GB de-DE fr-FR es-ES it-IT pt-BR pl-PL cs-CZ hu-HU ru-RU uk-UA tr-TR sv-SE fi-FI lv-LV hr-HR vi-VN ar-EG he-IL fa-IR th-TH ja-JP zh-CN ko-KR'.split(' ');

describe('dateShape', () => {
  it.each([
    ['en-US', 'MM/DD/YYYY'],
    ['en-GB', 'DD/MM/YYYY'],
    ['de-DE', 'DD.MM.YYYY'],
    ['sv-SE', 'YYYY-MM-DD'],
    ['ko-KR', 'YYYY. MM. DD'],
    ['ar-EG', 'DD/MM/YYYY'],
  ])('of %s is %s', (locale, shape) => {
    expect(dateShape(locale)).toBe(shape);
  });
});

describe('parseDateText', () => {
  it('reads back every text that formatDay writes, in each month and locale', () => {
    const days = Array.from({ length: 12 }, (_, i) => makeDay(2026, i + 1, 3 + i * 2));
    const wrong = LOCALES.flatMap((locale) =>
      days
        .filter((day) => {
          const read = parseDateText(formatDay(day, locale), { locale });
          return !('day' in read) || read.day !== day;
        })
        .map((day) => `${locale}: ${formatDay(day, locale)}`),
    );
    expect(wrong).toEqual([]);
  });

  it.each([
    ['de-DE', '15.12.2026'],
    ['de-DE', '15.12.26'],
    ['de-DE', ' 15-12-2026 '],
    ['de-DE', '15. Dezember 2026'],
    ['de-DE', '2026-12-15'],
    ['en-US', '12/15/2026'],
    ['en-US', 'December 15, 2026'],
    ['en-GB', '15 dec 2026'],
    ['en-GB', '15 Decem 2026'],
    ['ja-JP', '2026/12/15'],
  ])('reads in %s the text "%s"', (locale, text) => {
    expect(parseDateText(text, { locale })).toEqual({ day: '2026-12-15', minutes: null });
  });

  it.each([
    ['15 Dec 2026, 09:30', 570],
    ['15 Dec 2026 9:05 pm', 1265],
    ['15/12/2026 12:00 a.m.', 0],
    ['15 Dec 2026', null],
  ])('reads the time of "%s"', (text, minutes) => {
    expect(parseDateText(text, { locale: 'en-GB', withTime: true })).toEqual({ day: '2026-12-15', minutes });
  });

  it.each([
    ['31.02.2026', { kind: 'days', month: '2026-02-01', days: 28 }],
    ['30.02.2024', { kind: 'days', month: '2024-02-01', days: 29 }],
    ['15.13.2026', { kind: 'shape' }],
    ['0.1.2026', { kind: 'shape' }],
    ['15.12.202', { kind: 'shape' }],
    ['15. Foo 2026', { kind: 'shape' }],
    ['tomorrow', { kind: 'shape' }],
    ['', { kind: 'shape' }],
    ['15.12.2026 09:30', { kind: 'shape' }],
    ['31.12.2025', { kind: 'min', day: '2026-01-01' }],
    ['29.12.2026', { kind: 'max', day: '2026-12-28' }],
  ])('names the fault of "%s"', (text, fault) => {
    expect(parseDateText(text, { locale: 'de-DE', min: '2026-01-01', max: '2026-12-28', ...(text.includes('2024') ? { min: undefined } : {}) })).toEqual({ fault });
  });

  it('refuses a time that no clock shows', () => {
    expect(parseDateText('15.12.2026 24:10', { locale: 'de-DE', withTime: true })).toEqual({ fault: { kind: 'time' } });
  });
});

describe('faultText', () => {
  it('says what is wrong with the typed date', () => {
    expect(faultText({ kind: 'days', month: '2026-02-01', days: 28 }, DATE_WORDS, 'en-GB')).toBe('February 2026 has 28 days.');
    expect(faultText({ kind: 'shape' }, DATE_WORDS, 'de-DE')).toBe('Type a date as DD.MM.YYYY.');
    expect(faultText({ kind: 'max', day: '2026-12-28' }, DATE_WORDS, 'en-GB')).toBe('The last date is 28 Dec 2026.');
  });
});

describe('spanTexts', () => {
  it('writes a shared year once and one day once', () => {
    expect(spanTexts({ first: '2026-12-01', last: '2026-12-14' }, 'en-GB')).toEqual(['1 Dec', '14 Dec 2026']);
    expect(spanTexts({ first: '2025-12-31', last: '2026-01-02' }, 'en-GB')).toEqual(['31 Dec 2025', '2 Jan 2026']);
    expect(spanTexts({ first: '2026-12-01', last: '2026-12-01' }, 'en-GB')).toEqual(['1 Dec 2026']);
  });
});
