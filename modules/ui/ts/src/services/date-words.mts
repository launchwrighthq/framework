// The words of the calendar, the date field and the date range filter. They are part of `KitText`.

export interface DateWords {
  previousMonth: string;
  nextMonth: string;
  /** The name of the button that opens the calendar of a date field. */
  openCalendar: string;
  hour: string;
  minute: string;
  /** Closes the calendar of a date field with a time. */
  done: string;
  /** Writes the range of a date range filter. */
  apply: string;
  /** The names of the two typed ends of a range. */
  rangeFrom: string;
  rangeTo: string;
  /** The word between the two typed ends. */
  rangeJoin: string;
  /** A range on its trigger, such as `1 Dec to 14 Dec 2026`. */
  rangeText: (from: string, to: string) => string;
  /** The name of the list of ready ranges. */
  rangePresets: string;
  customRange: string;
  /** The trigger of a date range filter with no range. */
  anyDate: string;
  dayCount: (count: number) => string;
  /** The zone that counts the days, such as `Europe/Berlin` with `UTC+1`. */
  daysInZone: (zone: string, offset: string) => string;
  /** The faults of a typed date. `shape` is the shape of the locale, such as `DD.MM.YYYY`. */
  dateShape: (shape: string) => string;
  monthHasDays: (month: string, days: number) => string;
  timeShape: string;
  dateFrom: (day: string) => string;
  dateUntil: (day: string) => string;
}

export const DATE_WORDS: Readonly<DateWords> = Object.freeze({
  previousMonth: 'Previous month',
  nextMonth: 'Next month',
  openCalendar: 'Open the calendar',
  hour: 'Hour',
  minute: 'Minute',
  done: 'Done',
  apply: 'Apply',
  rangeFrom: 'From',
  rangeTo: 'To',
  rangeJoin: 'to',
  rangeText: (from: string, to: string) => `${from} to ${to}`,
  rangePresets: 'Ranges',
  customRange: 'Custom range',
  anyDate: 'Any date',
  dayCount: (count: number) => (count === 1 ? '1 day' : `${count} days`),
  daysInZone: (zone: string, offset: string) => (zone === offset ? `Days in ${zone}` : `Days in ${zone}, ${offset}`),
  dateShape: (shape: string) => `Type a date as ${shape}.`,
  monthHasDays: (month: string, days: number) => `${month} has ${days} days.`,
  timeShape: 'Type a time from 00:00 to 23:59.',
  dateFrom: (day: string) => `The first date is ${day}.`,
  dateUntil: (day: string) => `The last date is ${day}.`,
});
