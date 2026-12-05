import { systemClock, z } from '@launchwrighthq/kernel';
import type { LogLevel, LogRecord } from '../drivers/log/contract.mts';
import { redact, redactText } from './redact.mts';
import type { DriverStamp } from './stamp.mts';

/** A log record after redaction, ready for a driver to format. */
export interface LogLine {
  level: LogLevel;
  /** ISO 8601 time. */
  time: string;
  msg: string;
  fields: Record<string, unknown>;
}

/**
 * Redacts the fields and the message text of a record, fixes its time and adds `version` and `release` of the stamp
 * first. A record field of the same name does not replace them. Every log driver calls it.
 * `now` gives the time of a record without one.
 */
export function toLine(record: LogRecord, stamp: DriverStamp, now: () => Date = systemClock.date): LogLine {
  const fields: Record<string, unknown> = { version: stamp.version, release: stamp.release };
  for (const [k, v] of Object.entries(redact(record.fields ?? {}))) if (!(k in fields)) fields[k] = v;
  return { level: record.level, time: (record.time ?? now()).toISOString(), msg: redactText(record.msg), fields };
}

/** Config keys of a driver that sends in batches. */
export const batchConfig = {
  /** Records per request. A full batch is sent at once. */
  batchSize: z.number().int().positive().default(100),
  /** Milliseconds after the first buffered record before a timed send. 0 turns the timer off. */
  flushMs: z.number().int().nonnegative().default(1000),
  /** Python only: the most lines that wait for a send. A line past it is dropped and counted. */
  maxLines: z.number().int().positive().default(10_000),
  /** Python only: the seconds that `flush()` waits for the waiting lines to go out. */
  flushDeadlineSeconds: z.number().positive().default(5),
};
