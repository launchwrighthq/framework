// The browser client of the end-user routes of `notify`. It imports no UI library
// and no server module, so the Solid and React parts share it.

/** One inbox item as `GET /v1/notifications/inbox` gives it. */
export interface InboxItemView {
  id: string;
  type: string;
  title: string | null;
  body: string;
  link: string | null;
  data: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
}

export type ModeView = 'off' | 'instant' | 'hourly' | 'daily';

/** One cell of the preference matrix. */
export interface PreferenceCellView {
  type: string;
  channel: string;
  mode: ModeView;
  defaultMode: ModeView;
  custom: boolean;
}

/** One mute as `GET /v1/notifications/mutes` gives it. A null `subject` mutes the whole type. */
export interface MuteView {
  id: string;
  type: string;
  subject: string | null;
  /** ISO time, or null for a mute without an end. */
  until: string | null;
  createdAt: string;
}

/** The answer of a route that refused, with the code of its error body. */
export class NotifyUiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'NotifyUiError';
  }
}

/** The part of `EventSource` that the stream reads. */
export interface EventSourceLike {
  addEventListener(type: string, listener: (e: { data: string }) => void): void;
  close(): void;
}

export interface NotifyClientOptions {
  /** The origin of the API, for example `https://api.example.com`. Default: the page origin. */
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Opens the SSE stream. Default: `new EventSource(url, { withCredentials: true })`. */
  eventSource?: (url: string) => EventSourceLike;
  /** The CSRF token for a write. Default: the cookie `__Host-lw_csrf`. */
  csrf?: () => string | undefined;
}

export interface StreamHandlers {
  onUnread?: (unread: number) => void;
  onItem?: (item: InboxItemView) => void;
}

/** The end-user routes of notify. Each method throws `NotifyUiError` for a refusal. */
export interface NotifyClient {
  inbox(opts?: { unread?: boolean; before?: string; limit?: number }): Promise<{ items: InboxItemView[]; unread: number }>;
  unreadCount(): Promise<number>;
  /** Marks the listed items read, or every unread item. */
  read(ids?: string[]): Promise<{ read: number; unread: number }>;
  remove(id: string): Promise<void>;
  preferences(): Promise<PreferenceCellView[]>;
  setPreference(type: string, channel: string, mode: ModeView | 'default'): Promise<PreferenceCellView>;
  /** The live mutes of the user. */
  mutes(): Promise<MuteView[]>;
  /** Mutes a type, or one subject of it, until `until` (ISO time) or for good. */
  mute(type: string, opts?: { subject?: string; until?: string | null }): Promise<MuteView>;
  unmute(id: string): Promise<void>;
  /** The open beacon. */
  opened(mark: string): Promise<void>;
  /** Opens the inbox stream. Returns a function that closes it. */
  stream(handlers: StreamHandlers): () => void;
}

const BASE = '/v1/notifications';

function cookieCsrf(): string | undefined {
  const doc = (globalThis as { document?: { cookie?: string } }).document;
  const match = /(?:^|;\s*)__Host-lw_csrf=([^;]+)/.exec(doc?.cookie ?? '');
  return match?.[1];
}

/** A client of the notify routes. */
export function createNotifyClient(opts: NotifyClientOptions = {}): NotifyClient {
  const base = (opts.baseUrl ?? '').replace(/\/+$/, '');
  const doFetch = opts.fetch ?? globalThis.fetch.bind(globalThis);
  const csrf = opts.csrf ?? cookieCsrf;
  const open = opts.eventSource ?? ((url: string) => new EventSource(url, { withCredentials: true }) as unknown as EventSourceLike);

  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const token = method === 'GET' ? undefined : csrf();
    if (token !== undefined) headers['x-csrf-token'] = token;
    const res = await doFetch(`${base}${path}`, { method, headers, credentials: 'include', ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    const json = text === '' ? undefined : (JSON.parse(text) as unknown);
    if (!res.ok) {
      const error = (json as { error?: { code?: string; message?: string } } | undefined)?.error;
      throw new NotifyUiError(res.status, error?.code ?? 'notify.http', error?.message ?? `HTTP ${res.status}`);
    }
    return json as T;
  }

  return {
    inbox(o = {}) {
      const q = new URLSearchParams();
      if (o.unread) q.set('unread', '1');
      if (o.before !== undefined) q.set('before', o.before);
      if (o.limit !== undefined) q.set('limit', String(o.limit));
      const s = q.toString();
      return call('GET', `${BASE}/inbox${s === '' ? '' : `?${s}`}`);
    },
    async unreadCount() {
      return (await call<{ unread: number }>('GET', `${BASE}/inbox/unread-count`)).unread;
    },
    read(ids) {
      return call('POST', `${BASE}/inbox/read`, ids === undefined ? {} : { ids });
    },
    async remove(id) {
      await call('DELETE', `${BASE}/inbox/${encodeURIComponent(id)}`);
    },
    async preferences() {
      return (await call<{ cells: PreferenceCellView[] }>('GET', `${BASE}/preferences`)).cells;
    },
    setPreference(type, channel, mode) {
      return call('PUT', `${BASE}/preferences`, { type, channel, mode });
    },
    async mutes() {
      return (await call<{ mutes: MuteView[] }>('GET', `${BASE}/mutes`)).mutes;
    },
    mute(type, o = {}) {
      return call('POST', `${BASE}/mutes`, { type, ...o });
    },
    async unmute(id) {
      await call('DELETE', `${BASE}/mutes/${encodeURIComponent(id)}`);
    },
    async opened(mark) {
      await call('POST', `${BASE}/opened`, { mark });
    },
    stream(handlers) {
      const source = open(`${base}${BASE}/inbox/stream`);
      source.addEventListener('unread', (e) => handlers.onUnread?.((JSON.parse(e.data) as { unread: number }).unread));
      source.addEventListener('item', (e) => handlers.onItem?.(JSON.parse(e.data) as InboxItemView));
      return () => source.close();
    },
  };
}
