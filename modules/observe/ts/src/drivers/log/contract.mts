import type { Driver } from '@launchwrighthq/kernel';

/** The version of the log driver interface. A breaking change bumps it. */
export const LOG_SPEC_VERSION = '1';

/**
 * Capabilities of a log driver.
 * `batch`: write() buffers records, and flush() or a full batch sends them.
 * `query`: query() reads the stored lines back (`lw logs`).
 */
export const LOG_CAPABILITIES = ['batch', 'query'] as const;

/** A read of the stored lines. */
export interface LogQuery {
  /** The query in the language of the sink (LogsQL, the Datadog search syntax). Empty: every line. */
  text: string;
  /** The oldest time. */
  since: Date;
  /** The newest time. Default: now. */
  until?: Date;
  /** The most lines. */
  limit: number;
}

/** One stored line that query() returns. */
export interface LogEntry {
  /** ISO 8601 time. */
  time: string;
  level: string;
  msg: string;
  fields: Record<string, unknown>;
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/** One log line before a driver formats it. */
export interface LogRecord {
  level: LogLevel;
  msg: string;
  /** The time of the line. write() uses the current time when it is absent. */
  time?: Date;
  /**
   * Structured fields. A driver redacts secret keys before it sends them. A driver also sends
   * `version` and `release` of the stamp, and a field of that name does not replace them.
   */
  fields?: Record<string, unknown>;
}

/** A log sink. */
export interface LogDriver extends Driver {
  /** Accepts one record. A driver with `batch` sends it later; a send failure rejects flush(). */
  write(record: LogRecord): Promise<void>;
  /** Sends every buffered record. Rejects with LaunchwrightError when the sink refuses them. */
  flush(): Promise<void>;
  /** The stored lines that match, the newest first. Present only with `query`. Rejects with `observe.log.query`. */
  query?(q: LogQuery): Promise<LogEntry[]>;
}
