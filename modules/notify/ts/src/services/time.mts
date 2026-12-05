// Local time in a user's time zone: quiet windows and the daily digest hour.
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** A quiet window: from `start` to `end` local time (`HH:MM`) in `timezone`. */
export interface QuietWindow {
  timezone: string;
  start: string;
  end: string;
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DAY = 1440;
const MINUTE = 60_000;

/** True for an IANA time zone that this runtime knows. */
export function isTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch (cause) {
    // Intl refuses an unknown time zone with a RangeError.
    if (!(cause instanceof RangeError)) throw cause;
    return false;
  }
}

/** Minutes since local midnight of `HH:MM`. Throws `notify.quiet.invalid`. */
export function minutesOf(hhmm: string): number {
  const m = HHMM.exec(hhmm);
  if (!m) throw new LaunchwrightError('notify.quiet.invalid', `"${hhmm}" is not a time of day in HH:MM form.`, { context: { value: hhmm } });
  return Number(m[1]) * 60 + Number(m[2]);
}

const formats = new Map<string, Intl.DateTimeFormat>();

/** Minutes since local midnight of `at` in `tz`. */
export function localMinutes(at: Date, tz: string): number {
  let f = formats.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' });
    formats.set(tz, f);
  }
  let hour = 0;
  let minute = 0;
  for (const part of f.formatToParts(at)) {
    if (part.type === 'hour') hour = Number(part.value);
    if (part.type === 'minute') minute = Number(part.value);
  }
  return (hour % 24) * 60 + minute;
}

/**
 * The first instant after `at` (or `at` itself, when it is exactly on the minute) whose local time
 * in `tz` is `target` minutes after midnight. A daylight saving change moves the answer once to the
 * local time, or to the first minute after a skipped hour.
 */
export function nextLocal(at: Date, target: number, tz: string): Date {
  const floor = at.getTime() - (at.getTime() % MINUTE);
  const delta = (target - localMinutes(at, tz) + DAY) % DAY;
  let candidate = floor + delta * MINUTE;
  if (candidate < at.getTime()) candidate += DAY * MINUTE;
  // A daylight saving change between `at` and the candidate shifts the local time by the offset change.
  const drift = (((target - localMinutes(new Date(candidate), tz)) % DAY) + DAY + DAY / 2) % DAY - DAY / 2;
  if (drift !== 0) {
    const fixed = candidate + drift * MINUTE;
    if (fixed > at.getTime()) candidate = fixed;
  }
  return new Date(candidate);
}

/** True when `at` is inside the window. A window whose start equals its end is empty. */
export function inQuietWindow(at: Date, w: QuietWindow): boolean {
  const s = minutesOf(w.start);
  const e = minutesOf(w.end);
  if (s === e) return false;
  const m = localMinutes(at, w.timezone);
  return s < e ? m >= s && m < e : m >= s || m < e;
}

/**
 * The end of the window when `at` is inside it, else null. A send at `at` waits until this time.
 * It is never dropped.
 */
export function quietEnd(at: Date, w: QuietWindow): Date | null {
  if (!inQuietWindow(at, w)) return null;
  return nextLocal(at, minutesOf(w.end), w.timezone);
}

/** The send window of automatic types: from `startHour` to `endHour` local time. An end before the start spans midnight. */
export interface SendWindow {
  startHour: number;
  endHour: number;
}

/**
 * The first instant at or after `at` inside the send window in `tz`.
 * Inside the window it is `at`. Outside, it is the next local `startHour`, DST safe through
 * `nextLocal`. A window whose start equals its end is open all day.
 */
export function windowStart(at: Date, tz: string, w: SendWindow): Date {
  const s = w.startHour * 60;
  const e = (w.endHour % 24) * 60;
  if (s === e) return at;
  const m = localMinutes(at, tz);
  const inside = s < e ? m >= s && m < e : m >= s || m < e;
  return inside ? at : nextLocal(at, s, tz);
}

/** The cap across automatic types. */
export interface Cap {
  maxPerDay: number;
  minGapMs: number;
}

const DAY_MS = 86_400_000;

/**
 * The first instant at or after `at` that the cap allows, given the send times of the reader's other
 * capped notifications (sent or planned). A time is allowed when no other is within `minGapMs`, and
 * each 24 hours that hold it hold fewer than `maxPerDay` others. Pure, so a test gives exact times.
 */
export function capSlot(at: Date, taken: readonly Date[], cap: Cap): Date {
  const times = taken.map((d) => d.getTime()).sort((a, b) => a - b);
  const allowed = (t: number): boolean => {
    if (times.some((x) => Math.abs(x - t) < cap.minGapMs)) return false;
    // The fullest 24 hours that hold t start at t or at a taken time before it.
    const starts = [t, ...times.filter((x) => x <= t && t < x + DAY_MS)];
    return starts.every((w) => times.filter((x) => x >= w && x < w + DAY_MS).length < cap.maxPerDay);
  };
  const start = at.getTime();
  const candidates = [start, ...times.flatMap((x) => [x + cap.minGapMs, x + DAY_MS])].filter((t) => t >= start).sort((a, b) => a - b);
  for (const t of candidates) if (allowed(t)) return new Date(t);
  // Past the last taken time plus a day every rule holds.
  return new Date(Math.max(start, (times.at(-1) ?? start) + DAY_MS));
}
