import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { buildEvent, type ErrorEvent } from '../../services/exception.mts';
import { type StampOption, stampOf } from '../../services/stamp.mts';
import { type ErrorContext, ERRORS_SPEC_VERSION, type ErrorTracker, type IssueDetail, type IssueSummary, type ProjectKey } from './contract.mts';

export const fakeConfig = z.strictObject({
  /** The DSN that `projectKeys()` returns. */
  dsn: z.string().min(1).default('https://fakekey@errors.invalid/1'),
  /** The number of `flush` calls that fail first. */
  flushFailures: z.number().int().min(0).default(0),
});

/**
 * Keeps every event in memory, after redaction. For tests. The issue reads group the events by
 * the type and value of the thrown error: one issue per group, with the id `fake-<n>`. Each event
 * records the release id of the stamp in `release`, as the sentry driver sends it.
 */
export class FakeErrorTracker extends BaseDriver implements ErrorTracker {
  readonly events: ErrorEvent[] = [];
  /** The release id that each event records. */
  readonly release: string;
  /** The number of `flush` calls. */
  flushes = 0;
  /** While above 0, a `flush` takes one off and throws `observe.errors.send`, as a failed real send does. */
  flushFailures: number;
  private readonly cfg: z.infer<typeof fakeConfig>;

  constructor(cfg: Record<string, unknown> = {}, opts: StampOption = {}) {
    super('fake', ERRORS_SPEC_VERSION, ['export', 'issues']);
    this.cfg = fakeConfig.parse(cfg);
    this.flushFailures = this.cfg.flushFailures;
    this.release = stampOf(opts).release;
  }

  async capture(error: unknown, context?: ErrorContext): Promise<string> {
    const event = buildEvent(error, context, { platform: 'node', release: this.release });
    this.events.push(event);
    return event.event_id;
  }

  async flush(): Promise<void> {
    this.flushes += 1;
    if (this.flushFailures > 0) {
      this.flushFailures -= 1;
      throw new LaunchwrightError('observe.errors.send', 'fake: the flush failed');
    }
  }

  async listIssues(opts: { query?: string; limit: number }): Promise<IssueSummary[]> {
    return this.issues()
      .map(({ summary }) => summary)
      .filter((i) => opts.query === undefined || opts.query === 'is:unresolved' || i.title.includes(opts.query))
      .sort((a, b) => (a.lastSeen < b.lastSeen ? 1 : a.lastSeen > b.lastSeen ? -1 : 0))
      .slice(0, opts.limit);
  }

  async getIssue(id: string): Promise<IssueDetail | undefined> {
    const found = this.issues().find((i) => i.summary.id === id);
    if (!found) return undefined;
    const latest = found.events.at(-1) as ErrorEvent;
    return {
      ...found.summary,
      latest: { eventId: latest.event_id, exception: latest.exception.values.map((v) => ({ type: v.type, value: v.value })), tags: latest.tags },
    };
  }

  async hasEvent(eventId: string): Promise<boolean> {
    return this.events.some((e) => e.event_id === eventId);
  }

  async projectKeys(): Promise<ProjectKey[]> {
    return [{ id: 'fake', name: 'Default', active: true, dsn: this.cfg.dsn }];
  }

  private issues(): Array<{ summary: IssueSummary; events: ErrorEvent[] }> {
    const groups = new Map<string, ErrorEvent[]>();
    for (const e of this.events) {
      const top = e.exception.values.at(-1);
      const key = `${top?.type ?? 'Error'}: ${top?.value ?? ''}`;
      groups.set(key, [...(groups.get(key) ?? []), e]);
    }
    return [...groups].map(([title, events], n) => ({
      events,
      summary: {
        id: `fake-${n + 1}`,
        title,
        culprit: '',
        count: events.length,
        level: (events.at(-1) as ErrorEvent).level,
        status: 'unresolved',
        firstSeen: (events[0] as ErrorEvent).timestamp,
        lastSeen: (events.at(-1) as ErrorEvent).timestamp,
      },
    }));
  }
}
