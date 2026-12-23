// The optional peers of audience: `notify`, `payments`, `telegram` and `queue`. Each loads through
// `optionalPeer` with a literal specifier of `peer-imports.mjs`. Each interface lists only the
// members that audience reads, so a project without the peer type-checks the audience sources.
import { type Container, optionalPeer, type QueuePeer, type Token } from '@launchwrighthq/kernel';
import { importNotify, importPayments, importQueue, importTelegram } from './peer-imports.mjs';

/** The notification catalog of `notify`: each type with its channels. */
export interface PeerNotifyService {
  readonly catalog: { all(): ReadonlyArray<{ type: string; channels: Record<string, unknown> }> };
}

export interface NotifyPeer {
  readonly NOTIFY: Token<PeerNotifyService>;
}

export interface PaymentsPeer {
  readonly PAYMENTS: Token<unknown>;
}

export interface TelegramPeer {
  readonly TELEGRAM_USERS: Token<unknown>;
}

/** One event of the queue outbox, as a listener gets it. */
export interface PeerEnvelope<P> {
  tenant_id: string | null;
  payload: P;
}

export interface PeerOutbox {
  on<P>(event: string, handler: (env: PeerEnvelope<P>) => Promise<void>, opts?: { name?: string }): () => void;
}

export interface AudienceQueuePeer extends QueuePeer {
  readonly OUTBOX: Token<PeerOutbox>;
}

/** The figures of the notify catalog that the reach rows need. */
export interface NotifyFacts {
  /** The types that have an email channel. A user with every one of them off is opted out of email. */
  emailTypes: number;
  /** Every type and channel cell. A user with every cell off turned all off. */
  cells: number;
  /** The cells themselves: a switch of a user (type or channel `*`) covers some of them. */
  matrix: ReadonlyArray<{ type: string; channel: string }>;
}

/** Which optional module is on in the app: its package is installed and its provider bound its token. */
export interface ModulesOn {
  /** The catalog facts, or null when `notify` is off. */
  notify(): NotifyFacts | null;
  payments: boolean;
  telegram: boolean;
}

/** The modules that are on in `app`, read once at boot. The notify catalog is read at each call. */
export async function modulesOn(app: Container): Promise<ModulesOn> {
  const [notify, payments, telegram] = await Promise.all([
    optionalPeer<NotifyPeer>('@launchwrighthq/notify', importNotify),
    optionalPeer<PaymentsPeer>('@launchwrighthq/payments', importPayments),
    optionalPeer<TelegramPeer>('@launchwrighthq/telegram', importTelegram),
  ]);
  const service = notify !== undefined && app.has(notify.NOTIFY) ? () => app.get(notify.NOTIFY) : null;
  return {
    notify: () => (service === null ? null : notifyFacts(service())),
    payments: payments !== undefined && app.has(payments.PAYMENTS),
    telegram: telegram !== undefined && app.has(telegram.TELEGRAM_USERS),
  };
}

/** The email types and the cells of a notify catalog. */
export function notifyFacts(service: PeerNotifyService): NotifyFacts {
  const matrix = service.catalog.all().flatMap((d) => Object.keys(d.channels).map((channel) => ({ type: d.type, channel })));
  return { emailTypes: matrix.filter((c) => c.channel === 'email').length, cells: matrix.length, matrix };
}

/** `@launchwrighthq/queue`, or undefined when it is not installed. */
export function queuePeer(): Promise<AudienceQueuePeer | undefined> {
  return optionalPeer<AudienceQueuePeer>('@launchwrighthq/queue', importQueue);
}
