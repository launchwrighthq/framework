import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type LogLine, toLine } from '../../services/records.mts';
import { type DriverStamp, type StampOption, stampOf } from '../../services/stamp.mts';
import { LOG_SPEC_VERSION, type LogDriver, type LogEntry, type LogQuery, type LogRecord } from './contract.mts';

/** Config of the `fake` log driver. */
export const fakeConfig = z.strictObject({
  /** The number of `flush` calls that fail first. */
  flushFailures: z.number().int().min(0).default(0),
});

/** Keeps every line in memory, after redaction. For tests. `query` matches a text in the message. */
export class FakeLogDriver extends BaseDriver implements LogDriver {
  readonly lines: LogLine[] = [];
  /** The number of `flush` calls. */
  flushes = 0;
  /** While above 0, a `flush` takes one off and throws `observe.log.send`, as a failed real send does. */
  flushFailures: number;
  private readonly stamp: DriverStamp;

  constructor(cfg: Record<string, unknown> = {}, opts: StampOption = {}) {
    super('fake', LOG_SPEC_VERSION, ['query']);
    this.flushFailures = fakeConfig.parse(cfg).flushFailures;
    this.stamp = stampOf(opts);
  }

  async write(record: LogRecord): Promise<void> {
    this.lines.push(toLine(record, this.stamp));
  }

  async flush(): Promise<void> {
    this.flushes += 1;
    if (this.flushFailures > 0) {
      this.flushFailures -= 1;
      throw new LaunchwrightError('observe.log.send', 'fake: the flush failed');
    }
  }

  /** The kept lines whose message holds `q.text` (empty: every line) in the time range, the newest first. */
  async query(q: LogQuery): Promise<LogEntry[]> {
    const since = q.since.toISOString();
    const until = q.until?.toISOString();
    return this.lines
      .filter((l) => l.time >= since && (until === undefined || l.time <= until) && (q.text === '' || l.msg.includes(q.text)))
      .sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0))
      .slice(0, q.limit)
      .map((l) => ({ time: l.time, level: l.level, msg: l.msg, fields: l.fields }));
  }
}
