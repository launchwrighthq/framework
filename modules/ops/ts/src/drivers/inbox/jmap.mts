import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { providerRequest, readProviderBody, statusSuffix } from '@launchwrighthq/kernel/fetch';
import { type FetchLike, globalFetch } from '../../services/http.mts';
import { cutText } from '../../status/services/edge-http.mts';
import { htmlToText } from '../../status/services/edge-mail-text.mts';
import { INBOX_SPEC_VERSION, type InboxDriver, type InboxMail, type UnreadQuery } from './contract.mts';

export const jmapInboxConfig = z.strictObject({
  /** A JMAP API token with read and write access to mail, sent as `Authorization: Bearer`. */
  token: z.string().min(1),
  /** The JMAP session resource. Default: Fastmail. */
  sessionUrl: z.url({ protocol: /^https$/ }).default('https://api.fastmail.com/jmap/session'),
  /** Reads only this mailbox id. Default: every mailbox of the account. */
  mailboxId: z.string().min(1).optional(),
});

const AREA = 'ops.inbox';
const SUPPLIER = 'jmap';
const USING = ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'];
const MAIL_CAPABILITY = 'urn:ietf:params:jmap:mail';
const SUBJECT_MAX = 300;
const TEXT_MAX = 1500;
/** The largest body value that one mail gives, in bytes. The text keeps 1 500 characters. */
const BODY_BYTES = 16_384;

const session = z.object({ apiUrl: z.url({ protocol: /^https$/ }), primaryAccounts: z.record(z.string(), z.string()) });
const address = z.object({ email: z.string().nullish() });
const part = z.object({ partId: z.string().nullish(), type: z.string().nullish() });
const email = z.object({
  id: z.string().min(1),
  messageId: z.array(z.string()).nullish(),
  from: z.array(address).nullish(),
  to: z.array(address).nullish(),
  subject: z.string().nullish(),
  receivedAt: z.iso.datetime({ offset: true }),
  textBody: z.array(part).nullish(),
  htmlBody: z.array(part).nullish(),
  bodyValues: z.record(z.string(), z.object({ value: z.string() })).nullish(),
});
const invocation = z.tuple([z.string(), z.record(z.string(), z.unknown()), z.string()]);
const apiAnswer = z.object({ methodResponses: z.array(invocation) });
const getAnswer = z.object({ list: z.array(email) });
const setAnswer = z.object({ notUpdated: z.record(z.string(), z.unknown()).nullish() });

type Email = z.infer<typeof email>;

/** The status suffixes that the inbox keeps. Every other status is `http`. */
function classify(status: number): string {
  const suffix = statusSuffix(status);
  return suffix === 'auth' || suffix === 'unavailable' ? suffix : 'http';
}

/** A JMAP `UTCDate`: an ISO time in UTC without a zero fraction. */
function utcDate(d: Date): string {
  return d.toISOString().replace(/\.000Z$/, 'Z');
}

/** The text of a mail: its text parts, else its HTML parts as text with each link kept. */
function textOf(e: Email): string {
  const values = e.bodyValues ?? {};
  const read = (parts: Email['textBody']): string =>
    (parts ?? [])
      .map((p) => {
        const value = p.partId == null ? undefined : values[p.partId]?.value;
        if (value === undefined) return '';
        return p.type === 'text/html' ? htmlToText(value) : value.trim();
      })
      .filter((t) => t !== '')
      .join('\n');
  const text = read(e.textBody);
  return text !== '' ? text : read(e.htmlBody);
}

function mailOf(e: Email): InboxMail {
  const id = e.messageId?.[0];
  return {
    id: e.id,
    from: e.from?.[0]?.email ?? '',
    to: e.to?.[0]?.email ?? '',
    subject: cutText((e.subject ?? '').trim(), SUBJECT_MAX),
    text: cutText(textOf(e), TEXT_MAX),
    date: new Date(e.receivedAt).toISOString(),
    messageId: id === undefined || id === '' ? `jmap-${e.id}` : `<${id}>`,
  };
}

/**
 * JMAP mail (RFC 8620 and RFC 8621), for example Fastmail. It reads the session resource once for
 * the API URL and the mail account, then sends `Email/query` (no `$seen` keyword, `receivedAt` at
 * or after `since`, oldest first) with `Email/get` in one request, and `Email/set` of the `$seen`
 * keyword for markSeen(). The token goes in the `Authorization` header only.
 */
export class JmapInboxDriver extends BaseDriver implements InboxDriver {
  private readonly cfg: z.infer<typeof jmapInboxConfig>;
  private readonly fetchFn: FetchLike;
  private account: Promise<{ apiUrl: string; accountId: string }> | undefined;

  constructor(cfg: Record<string, unknown>, opts: { fetch?: FetchLike | undefined } = {}) {
    super('jmap', INBOX_SPEC_VERSION, []);
    this.cfg = jmapInboxConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async unread(query: UnreadQuery): Promise<InboxMail[]> {
    const { accountId } = await this.session();
    const filter = {
      notKeyword: '$seen',
      ...(query.since === undefined ? {} : { after: utcDate(query.since) }),
      ...(this.cfg.mailboxId === undefined ? {} : { inMailbox: this.cfg.mailboxId }),
    };
    const answers = await this.call([
      ['Email/query', { accountId, filter, sort: [{ property: 'receivedAt', isAscending: true }], limit: query.limit }, 'q'],
      [
        'Email/get',
        {
          accountId,
          '#ids': { resultOf: 'q', name: 'Email/query', path: '/ids' },
          properties: ['id', 'messageId', 'from', 'to', 'subject', 'receivedAt', 'textBody', 'htmlBody', 'bodyValues'],
          fetchTextBodyValues: true,
          fetchHTMLBodyValues: true,
          maxBodyValueBytes: BODY_BYTES,
        },
        'g',
      ],
    ]);
    const { list } = readProviderBody(getAnswer, answers.get('g'), { area: AREA, supplier: SUPPLIER, what: 'Email/get' });
    return list.map(mailOf).sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  }

  async markSeen(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    const { accountId } = await this.session();
    const update = Object.fromEntries(ids.map((id) => [id, { 'keywords/$seen': true }]));
    const answers = await this.call([['Email/set', { accountId, update }, 's']]);
    const { notUpdated } = readProviderBody(setAnswer, answers.get('s'), { area: AREA, supplier: SUPPLIER, what: 'Email/set' });
    const refused = Object.keys(notUpdated ?? {});
    if (refused.length > 0) {
      throw new LaunchwrightError(`${AREA}.refused`, `jmap: the server did not mark ${refused.length} of ${ids.length} mail(s) as seen`, {
        context: { supplier: SUPPLIER, refused: refused.length },
      });
    }
  }

  /** The API URL and the mail account id, read once from the session resource. A failed read is read again next time. */
  private session(): Promise<{ apiUrl: string; accountId: string }> {
    this.account ??= this.readSession().catch((err: unknown) => {
      this.account = undefined;
      throw err;
    });
    return this.account;
  }

  private async readSession(): Promise<{ apiUrl: string; accountId: string }> {
    const res = await providerRequest(this.fetchFn, { area: AREA, supplier: SUPPLIER, what: 'session', req: { url: this.cfg.sessionUrl, headers: this.auth() }, classify });
    const s = readProviderBody(session, res.body, { area: AREA, supplier: SUPPLIER, what: 'session' });
    const accountId = s.primaryAccounts[MAIL_CAPABILITY];
    if (accountId === undefined) {
      throw new LaunchwrightError(`${AREA}.read`, 'jmap: the session names no primary mail account', { context: { supplier: SUPPLIER, field: 'primaryAccounts' } });
    }
    return { apiUrl: s.apiUrl, accountId };
  }

  /** Sends one API request and gives each method answer by its call id. A method error rejects. */
  private async call(methodCalls: Array<[string, Record<string, unknown>, string]>): Promise<Map<string, unknown>> {
    const { apiUrl } = await this.session();
    const res = await providerRequest(this.fetchFn, {
      area: AREA,
      supplier: SUPPLIER,
      what: methodCalls.map(([name]) => name).join(', '),
      req: { method: 'POST', url: apiUrl, headers: this.auth(), json: { using: USING, methodCalls } },
      classify,
    });
    const { methodResponses } = readProviderBody(apiAnswer, res.body, { area: AREA, supplier: SUPPLIER, what: 'API' });
    const out = new Map<string, unknown>();
    for (const [name, args, callId] of methodResponses) {
      if (name === 'error') {
        const type = typeof args.type === 'string' ? args.type : 'unknown';
        const suffix = type === 'forbidden' || type === 'accountNotFound' ? 'auth' : 'http';
        throw new LaunchwrightError(`${AREA}.${suffix}`, `jmap: method call ${callId} failed with ${type}`, { context: { supplier: SUPPLIER, type } });
      }
      out.set(callId, args);
    }
    return out;
  }

  private auth(): Record<string, string> {
    return { authorization: `Bearer ${this.cfg.token}` };
  }
}
