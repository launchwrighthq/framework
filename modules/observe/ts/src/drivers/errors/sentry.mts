import { BaseDriver, LaunchwrightError, systemClock, z } from '@launchwrighthq/kernel';
import { buildEvent, type ErrorEvent } from '../../services/exception.mts';
import { type FetchLike, globalFetch, type HttpOptions, httpConfig, post, readJson, request } from '../../services/http.mts';
import { PACKAGE_VERSION } from '../../services/package.mts';
import { SendQueue } from '../../services/send-queue.mts';
import { type DriverStamp, type StampOption, stampOf } from '../../services/stamp.mts';
import { type ErrorContext, ERRORS_SPEC_VERSION, type ErrorTracker, type IssueDetail, type IssueSummary, type ProjectKey } from './contract.mts';

export const sentryConfig = z.strictObject({
  /** The project DSN of Sentry or GlitchTip: `https://<public key>@<host>/<project id>`. */
  dsn: z.string().min(1),
  environment: z.string().min(1).optional(),
  /** Removed. The release comes from config section `stamp` (`LW_RELEASE`), so no project sets it. */
  release: z.never({ error: 'is removed: the sentry driver sends the release of config section stamp (LW_RELEASE)' }).optional(),
  serverName: z.string().min(1).optional(),
  /** The web API of `lw errors`: a token with `project:read` and `event:read`. Sent as a bearer token. */
  apiToken: z.string().min(1).optional(),
  /** The organization slug and the project slug of the API reads. */
  organization: z.string().min(1).optional(),
  project: z.string().min(1).optional(),
  /** The API base URL. Default: the scheme and host of the DSN. */
  apiUrl: z.url().optional(),
  ...httpConfig,
});
export type SentryConfig = z.infer<typeof sentryConfig>;

/** The `sentry_client` of the auth header: the name and the version of this package. */
export const SENTRY_CLIENT = `launchwright.observe/${PACKAGE_VERSION}`;

/** The parts of a DSN that a send needs. */
export interface Dsn {
  publicKey: string;
  projectId: string;
  /** `<scheme>://<host>[:port]<path>/api/<project id>/envelope/` */
  envelopeUrl: string;
}

/** Parses a DSN. A bad DSN throws LaunchwrightError with `context.key` `dsn`; the message omits the DSN. */
export function parseDsn(dsn: string): Dsn {
  let url: URL;
  try {
    url = new URL(dsn);
  } catch (cause) {
    throw new LaunchwrightError('observe.errors.dsn', 'the DSN is not a URL', { cause, context: { key: 'dsn' } });
  }
  const parts = url.pathname.split('/').filter(Boolean);
  const projectId = parts.pop();
  if (!url.username || !projectId || !/^https?:$/.test(url.protocol)) {
    throw new LaunchwrightError('observe.errors.dsn', 'the DSN needs the form https://<public key>@<host>/<project id>', {
      context: { key: 'dsn' },
    });
  }
  const path = parts.length > 0 ? `/${parts.join('/')}` : '';
  return {
    publicKey: decodeURIComponent(url.username),
    projectId,
    envelopeUrl: `${url.protocol}//${url.host}${path}/api/${projectId}/envelope/`,
  };
}

/** Serialises one event as a Sentry envelope: the envelope header, the item header, the event. `sentAt` is the send time. */
export function envelope(event: ErrorEvent, dsn: string, sentAt: Date = systemClock.date()): string {
  const payload = JSON.stringify(event);
  const header = { event_id: event.event_id, sent_at: sentAt.toISOString(), dsn };
  const item = { type: 'event', content_type: 'application/json', length: Buffer.byteLength(payload) };
  return `${JSON.stringify(header)}\n${JSON.stringify(item)}\n${payload}\n`;
}

/**
 * Sends each error as a Sentry envelope (`POST <host>/api/<project id>/envelope/`).
 * GlitchTip takes the same protocol, so the driver serves both. Each event carries the release
 * id of the stamp.
 */
export class SentryErrorTracker extends BaseDriver implements ErrorTracker {
  private readonly cfg: SentryConfig;
  private readonly dsn: Dsn;
  private readonly fetchFn: FetchLike;
  private readonly stamp: DriverStamp;
  private readonly queue: SendQueue<string>;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions & StampOption = {}) {
    super('sentry', ERRORS_SPEC_VERSION, ['export', 'issues']);
    this.cfg = sentryConfig.parse(cfg);
    this.dsn = parseDsn(this.cfg.dsn);
    this.fetchFn = opts.fetch ?? globalFetch;
    this.stamp = stampOf(opts);
    this.queue = new SendQueue('sentry', (body) => this.send(body), opts.limits);
  }

  /** The events that wait for a send, the one in flight included. */
  get pendingBatches(): number {
    return this.queue.pending;
  }

  /** Resolves with the event id when the event is sent, or dropped by the cap of waiting events. */
  async capture(error: unknown, context?: ErrorContext): Promise<string> {
    const event = buildEvent(error, context, {
      platform: 'node',
      environment: this.cfg.environment,
      release: this.stamp.release,
      serverName: this.cfg.serverName,
    });
    await this.queue.enqueue(envelope(event, this.cfg.dsn));
    return event.event_id;
  }

  /** Waits for every event in the queue. A failed send already rejected its own capture(). */
  flush(): Promise<void> {
    return this.queue.idle();
  }

  private async send(body: string): Promise<void> {
    const headers = {
      'content-type': 'application/x-sentry-envelope',
      'x-sentry-auth': `Sentry sentry_version=7, sentry_client=${SENTRY_CLIENT}, sentry_key=${this.dsn.publicKey}`,
    };
    await post(this.fetchFn, 'observe.errors.send', 'sentry', this.dsn.envelopeUrl, headers, body, this.cfg.timeoutMs);
  }

  /** The unresolved issues (or the `query` ones), from `GET /api/0/projects/<org>/<project>/issues/`. */
  async listIssues(opts: { query?: string; limit: number }): Promise<IssueSummary[]> {
    const query = new URLSearchParams({ query: opts.query ?? 'is:unresolved', limit: String(opts.limit) });
    const rows = await this.api<SentryIssue[]>(`${this.projectPath()}/issues/?${query.toString()}`);
    return rows.map(issueSummary);
  }

  /** One issue and its newest event, from `GET /api/0/issues/<id>/` and `.../events/latest/`. */
  async getIssue(id: string): Promise<IssueDetail | undefined> {
    const issue = await this.api<SentryIssue>(`/api/0/issues/${encodeURIComponent(id)}/`, true);
    if (issue === undefined) return undefined;
    const event = await this.api<SentryEvent>(`/api/0/issues/${encodeURIComponent(id)}/events/latest/`, true);
    const out: IssueDetail = issueSummary(issue);
    if (event) {
      const exception = (event.entries ?? []).filter((e) => e.type === 'exception').flatMap((e) => e.data?.values ?? []);
      out.latest = {
        eventId: event.eventID ?? event.id ?? '',
        exception: exception.map((v) => ({ type: v.type ?? 'Error', value: v.value ?? '' })),
        tags: Object.fromEntries((event.tags ?? []).map((t) => [t.key, t.value])),
      };
    }
    return out;
  }

  /** True when `GET /api/0/projects/<org>/<project>/events/<event id>/` finds the event. */
  async hasEvent(eventId: string): Promise<boolean> {
    return (await this.api<unknown>(`${this.projectPath()}/events/${encodeURIComponent(eventId)}/`, true)) !== undefined;
  }

  /** The client keys of the project with their public DSN, from `GET /api/0/projects/<org>/<project>/keys/`. */
  async projectKeys(): Promise<ProjectKey[]> {
    const rows = await this.api<Array<{ id: string; name?: string; label?: string; isActive?: boolean; dsn?: { public?: string } }>>(`${this.projectPath()}/keys/`);
    return rows.map((k) => ({ id: String(k.id), name: k.name ?? k.label ?? '', active: k.isActive ?? true, dsn: k.dsn?.public ?? '' }));
  }

  private projectPath(): string {
    const { organization, project } = this.cfg;
    if (!organization || !project) {
      throw new LaunchwrightError('observe.errors.api', 'sentry: the API reads need observe.errors.drivers.sentry.organization and project', {
        context: { key: 'observe.errors.drivers.sentry.organization' },
      });
    }
    return `/api/0/projects/${encodeURIComponent(organization)}/${encodeURIComponent(project)}`;
  }

  private async api<T>(path: string, missingIsUndefined = false): Promise<T> {
    if (!this.cfg.apiToken) {
      throw new LaunchwrightError('observe.errors.api', 'sentry: the API reads need observe.errors.drivers.sentry.apiToken', {
        context: { key: 'observe.errors.drivers.sentry.apiToken' },
      });
    }
    const base = (this.cfg.apiUrl ?? new URL(this.dsn.envelopeUrl).origin).replace(/\/+$/, '');
    const headers = { authorization: `Bearer ${this.cfg.apiToken}`, accept: 'application/json' };
    let res: Response;
    try {
      res = await request(this.fetchFn, 'observe.errors.api', 'sentry', 'GET', `${base}${path}`, headers, undefined, this.cfg.timeoutMs);
    } catch (error) {
      // A missing issue or event is an answer, not a failure.
      if (missingIsUndefined && error instanceof LaunchwrightError && error.context.status === 404) return undefined as T;
      throw error;
    }
    return readJson<T>(res, 'observe.errors.api', 'sentry');
  }
}

interface SentryIssue {
  id: string;
  title?: string;
  culprit?: string;
  count?: string | number;
  level?: string;
  status?: string;
  firstSeen?: string;
  lastSeen?: string;
}

interface SentryEvent {
  id?: string;
  eventID?: string;
  entries?: Array<{ type: string; data?: { values?: Array<{ type?: string; value?: string }> } }>;
  tags?: Array<{ key: string; value: string }>;
}

function issueSummary(i: SentryIssue): IssueSummary {
  return {
    id: String(i.id),
    title: i.title ?? '',
    culprit: i.culprit ?? '',
    count: Number(i.count ?? 0),
    level: i.level ?? '',
    status: i.status ?? '',
    firstSeen: i.firstSeen ?? '',
    lastSeen: i.lastSeen ?? '',
  };
}
