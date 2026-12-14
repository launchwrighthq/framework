// The pull of alert mail from a mailbox that cannot route mail to the status Worker.
import { type Container, type DriverFactory, LaunchwrightError, type Logger, Manager, messageOf } from '@launchwrighthq/kernel';
import type { InboxDriver } from '../../drivers/inbox/contract.mts';
import { FakeInboxDriver } from '../../drivers/inbox/fake.mts';
import { JmapInboxDriver } from '../../drivers/inbox/jmap.mts';
import type { OpsStatusConfig } from '../config.mts';
import type { RouteResult, StatusEventSink } from './event.mts';
import { mailEvent } from './mail-event.mts';

/** One pull run takes at most this many mails. */
export const PULL_LIMIT = 15;

/** The inbox drivers. `opsStatus.mail.inbox` names one with `driver` and gives its config. */
export class InboxManager extends Manager<InboxDriver> {
  protected readonly kind = 'ops.inbox';
  protected readonly drivers: Record<string, DriverFactory<InboxDriver>> = {
    fake: (cfg) => new FakeInboxDriver(cfg),
    jmap: (cfg) => new JmapInboxDriver(cfg),
  };
}

/** The inbox manager of `opsStatus.mail.inbox`, or undefined when no inbox is set. */
export function inboxManagerOf(config: OpsStatusConfig, container: Container): InboxManager | undefined {
  const inbox = config.mail.inbox;
  if (inbox === undefined) return undefined;
  const { driver, ...cfg } = inbox;
  return new InboxManager({ default: driver, drivers: { [driver]: cfg } }, container);
}

export interface MailPullDeps {
  config: OpsStatusConfig;
  inbox: InboxDriver;
  router: StatusEventSink;
  log: Logger;
}

/** What one pull did: the mails it read and what the router did with each. */
export interface MailPullRun {
  read: number;
  routed: RouteResult[];
}

/**
 * One pull: the unread mail since `opsStatus.mail.since`, oldest first, at most 15. Each mail goes
 * through the router, then is marked read. The router stores each `Message-ID` once, so a mail
 * that the Worker pushed too, or a pull after a failed markSeen(), sends nothing twice.
 */
export class MailPull {
  constructor(private readonly deps: MailPullDeps) {}

  async run(): Promise<MailPullRun> {
    const since = this.deps.config.mail.since;
    const mails = await this.deps.inbox.unread({ since: since === undefined ? undefined : new Date(since), limit: PULL_LIMIT });
    const routed: RouteResult[] = [];
    const done: string[] = [];
    let failure: unknown;
    for (const mail of mails) {
      try {
        routed.push(await this.deps.router.route(mailEvent(mail)));
      } catch (err) {
        // The mail stays unread, and the next pull routes it again. The mails after it wait too.
        failure = err;
        break;
      }
      done.push(mail.id);
    }
    if (done.length > 0) await this.deps.inbox.markSeen(done);
    if (failure !== undefined) {
      throw new LaunchwrightError('ops.status.mail.route', `status mail pull: mail ${done.length + 1} of ${mails.length} not routed: ${messageOf(failure)}`, {
        cause: failure,
        context: { read: mails.length, routed: done.length },
      });
    }
    this.deps.log.info('ops.status.mail.pulled', { read: mails.length, delivered: routed.filter((r) => r.delivered.length > 0).length });
    return { read: mails.length, routed };
  }
}
