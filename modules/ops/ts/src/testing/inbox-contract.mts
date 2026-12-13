import { LaunchwrightError, moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { INBOX_SPEC_VERSION, type InboxDriver } from '../drivers/inbox/contract.mts';

/** The credential in an inbox fixture holds this mark. No mail and no error may hold it. */
const SECRET_MARK = 'sekret';

/** The mailbox answers a contract case asks for. `seen` answers the read after markSeen() too. */
export type InboxScenario = 'healthy' | 'seen' | 'refused' | 'broken';

const noSecret = (value: unknown): void => {
  const text = value instanceof LaunchwrightError ? JSON.stringify({ message: value.message, context: value.context }) : JSON.stringify(value);
  expect(text).not.toContain(SECRET_MARK);
};

async function rejection(p: Promise<unknown>): Promise<LaunchwrightError> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(LaunchwrightError);
  return err as LaunchwrightError;
}

/**
 * The inbox contract. `arrange` makes the mailbox answer the scenario: a recorded fixture for a
 * real driver, the mail and `scenario` for the fake. `since` and `limit` are the query of each
 * read, and `subjects` the subjects that the healthy mailbox gives for it, oldest first.
 */
export function inboxContract(opts: { arrange(d: InboxDriver, s: InboxScenario): void; since: Date; limit: number; subjects: string[] }) {
  const query = { since: opts.since, limit: opts.limit };
  return defineContract<InboxDriver>(
    'ops.inbox',
    INBOX_SPEC_VERSION,
    [
      {
        name: 'unread gives the unread mail since the start time, oldest first, at most the limit',
        async run(d) {
          opts.arrange(d, 'healthy');
          const mails = await d.unread(query);
          expect(mails.map((m) => m.subject)).toEqual(opts.subjects);
          expect(mails.length).toBeLessThanOrEqual(opts.limit);
          const times = mails.map((m) => Date.parse(m.date));
          expect(times).toEqual([...times].sort((a, b) => a - b));
          for (const m of mails) {
            expect(times.every((t) => t >= opts.since.getTime())).toBe(true);
            expect(m.id.length).toBeGreaterThan(0);
            expect(m.messageId.length).toBeGreaterThan(0);
            expect(m.subject.length).toBeLessThanOrEqual(300);
            expect(m.text.length).toBeLessThanOrEqual(1500);
          }
        },
      },
      {
        name: 'markSeen marks the mail read, so the next unread skips it',
        async run(d) {
          opts.arrange(d, 'seen');
          const first = await d.unread(query);
          expect(first.length).toBeGreaterThan(0);
          await d.markSeen(first.map((m) => m.id));
          expect(await d.unread(query)).toEqual([]);
        },
      },
      {
        name: 'a rejected credential rejects with ops.inbox.auth, and the error holds no credential',
        async run(d) {
          opts.arrange(d, 'refused');
          const err = await rejection(d.unread(query));
          expect(err.code).toBe('ops.inbox.auth');
          noSecret(err);
        },
      },
      {
        name: 'an unreadable answer rejects with ops.inbox.read',
        async run(d) {
          opts.arrange(d, 'broken');
          const err = await rejection(d.unread(query));
          expect(err.code).toBe('ops.inbox.read');
          noSecret(err);
        },
      },
      {
        name: 'no mail holds the credential',
        async run(d) {
          opts.arrange(d, 'healthy');
          noSecret(await d.unread(query));
        },
      },
    ],
    { casesFile: moduleFixture(import.meta.url, 'contract/inbox.cases.json') },
  );
}
