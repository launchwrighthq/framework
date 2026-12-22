// The date rules that the root export and both kits export: no DOM and no UI library.
export { addDays, addMonths, type CalendarDay, type DaySpan, isCalendarDay, monthOf, spanLength } from './calendar-days.mts';
export { calendarNames, type CalendarNames, type WeekdayName, weekStartOf } from './calendar-names.mts';
export { type DateRangePreset, type DateRangeValue, lastDays, PRESET_DAYS, presetRange } from './date-presets.mts';
export { type DateFault, dateShape, formatDay, type ParsedDate, parseDateText, type ParseDateOptions } from './date-text.mts';
export { DATE_WORDS, type DateWords } from './date-words.mts';
export { dayOf, daysOfRange, instantOf, type InstantRange, minutesOf, rangeOfDays, startOfDay, zoneOffset } from './zoned-days.mts';
