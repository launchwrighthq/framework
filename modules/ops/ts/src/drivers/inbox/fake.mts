import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { INBOX_SPEC_VERSION, type InboxDriver, type InboxMail, type UnreadQuery } from './contract.mts';

/** What the fake answers: its mail, a rejected credential, or an unreadable body. */
export type FakeInboxScenario = 'healthy' | 'refused' | 'broken';

const fakeMail = z.strictObject({
  id: z.string().min(1),
  from: z.string(),
  to: z.string().default(''),
  subject: z.string().max(300),
  text: z.string().max(1500).default(''),
  date: z.iso.datetime(),
  messageId: z.string().min(1),
});

export const fakeInboxConfig = z.strictObject({
  /** The mail in the mailbox. Each starts unread. */
  mails: z.array(fakeMail).default([]),
  scenario: z.enum(['healthy', 'refused', 'broken']).default('healthy'),
});

/** A mailbox in memory. For tests and for a project that has no pull mailbox yet. */
export class FakeInboxDriver extends BaseDriver implements InboxDriver {
  scenario: FakeInboxScenario;
  readonly mails: InboxMail[];
  readonly seen = new Set<string>();

  constructor(cfg: Record<string, unknown> = {}) {
    super('fake', INBOX_SPEC_VERSION, []);
    const parsed = fakeInboxConfig.parse(cfg);
    this.mails = parsed.mails;
    this.scenario = parsed.scenario;
  }

  /** Puts one more unread mail in the mailbox. */
  add(mail: InboxMail): void {
    this.mails.push(mail);
  }

  async unread(query: UnreadQuery): Promise<InboxMail[]> {
    this.fail();
    const from = query.since?.getTime() ?? Number.NEGATIVE_INFINITY;
    return this.mails
      .filter((m) => !this.seen.has(m.id) && Date.parse(m.date) >= from)
      .sort((a, b) => Date.parse(a.date) - Date.parse(b.date))
      .slice(0, query.limit)
      .map((m) => ({ ...m }));
  }

  async markSeen(ids: readonly string[]): Promise<void> {
    this.fail();
    for (const id of ids) this.seen.add(id);
  }

  private fail(): void {
    if (this.scenario === 'refused') {
      throw new LaunchwrightError('ops.inbox.auth', 'fake: the mailbox rejected the credential (HTTP 401)', { context: { supplier: 'fake', status: 401 } });
    }
    if (this.scenario === 'broken') throw new LaunchwrightError('ops.inbox.read', 'fake: unreadable mailbox body (at methodResponses)', { context: { supplier: 'fake' } });
  }
}
