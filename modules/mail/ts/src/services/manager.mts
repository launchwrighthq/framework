import { DB, type Db } from '@launchwrighthq/db';
import { type Clock, CLOCK, type Container, type DriverFactory, type EventBus, EVENTS, LaunchwrightError, LOGGER, type Logger, Manager, systemClock } from '@launchwrighthq/kernel';
import type { MailConfig } from '../config.mts';
import type { AddressInput, MailMessage, MailTransport, SendResult } from '../drivers/transport/contract.mts';
import { FakeTransport } from '../drivers/transport/fake.mts';
import { LogTransport } from '../drivers/transport/log.mts';
import { MailgunTransport } from '../drivers/transport/mailgun.mts';
import { RapidmailTransport } from '../drivers/transport/rapidmail.mts';
import { ResendTransport } from '../drivers/transport/resend.mts';
import { SmtpTransport } from '../drivers/transport/smtp.mts';
import { MailInbound } from './inbound.mts';
import { parseAddress } from './message.mts';
import { MailOutbox } from './outbox.mts';
import { MailSuppressions } from './suppressions.mts';
import { MailRenderer, type RenderedMail, type RenderOptions, type TemplateVars } from './render.mts';
import { TemplateVersions } from './templates.mts';

/** Driver configs get the section-level `from` when they have none of their own. */
function withFrom(cfg: Record<string, unknown>, from: string | undefined): Record<string, unknown> {
  return from !== undefined && cfg.from === undefined ? { ...cfg, from } : cfg;
}

function clockOf(c: Container): Clock {
  return c.has(CLOCK) ? c.get(CLOCK) : systemClock;
}

function loggerOf(c: Container): Pick<Logger, 'info'> {
  return c.has(LOGGER) ? c.get(LOGGER) : { info: (m, f) => process.stdout.write(`${JSON.stringify({ level: 'info', msg: m, ...f })}\n`) };
}

/** What an `onSent` hook gets: the message as the caller gave it (rendered for a template) and the result. */
export interface SentMail {
  message: MailMessage;
  result: SendResult;
  /** The template id of a template message. */
  template?: string;
}

/** Runs after each send that worked. A hook that throws is logged; the send stays sent. */
export type SentHook = (sent: SentMail) => void | Promise<void>;

function list(input: AddressInput | AddressInput[] | undefined): AddressInput[] {
  if (input === undefined) return [];
  return Array.isArray(input) ? input : [input];
}

function emailOf(a: AddressInput): string | undefined {
  return parseAddress(a)?.email.toLowerCase();
}

/** A template message: `send` renders `template` in `locale` with `vars`, then sends it. */
export type TemplateMessage = Omit<MailMessage, 'subject' | 'html' | 'text'> & {
  template: string;
  locale: string;
  vars?: TemplateVars;
} & RenderOptions;

/**
 * The `mail` module. `driver(name?)` gives a transport. Also: `send()` (a message or a template),
 * `render()`, `inbound.verify()` and `templates` (the override rows of `mail_templates`).
 */
export class MailManager extends Manager<MailTransport> {
  protected readonly kind = 'mail';
  protected readonly drivers: Record<string, DriverFactory<MailTransport>>;
  readonly renderer: MailRenderer;
  readonly inbound: MailInbound;
  private versionStore: TemplateVersions | undefined;
  private readonly sentHooks: SentHook[] = [];
  private suppressionStore: MailSuppressions | undefined;
  private outboxStore: MailOutbox | undefined;

  constructor(
    readonly settings: MailConfig,
    container: Container,
  ) {
    super(settings, container);
    const from = settings.from;
    this.drivers = {
      mailgun: (cfg) => new MailgunTransport(withFrom(cfg, from)),
      resend: (cfg) => new ResendTransport(withFrom(cfg, from)),
      rapidmail: (cfg) => new RapidmailTransport(withFrom(cfg, from)),
      smtp: (cfg) => new SmtpTransport(withFrom(cfg, from)),
      log: (cfg, c) => new LogTransport(withFrom(cfg, from), loggerOf(c)),
      fake: (cfg) => new FakeTransport(withFrom(cfg, from)),
    };
    this.renderer = new MailRenderer(settings.templates, () => this.templatesOrUndefined());
    this.inbound = new MailInbound(settings.inbound, () => clockOf(container).date());
  }

  /**
   * Adds the mail template folder of a module (`<dir>/<templateId>/`). A project template file of
   * the same id (`templates.dir`) wins, and an override row of `mail_templates` wins over both.
   */
  addTemplateDir(dir: string): this {
    this.renderer.files.addModuleDir(dir);
    return this;
  }

  /** The override rows of `mail_templates`. Needs `db`. */
  get templates(): TemplateVersions {
    const store = this.templatesOrUndefined();
    if (!store) {
      throw new LaunchwrightError('mail.template.store', 'Template overrides need the db module: install it and bind DB.', {});
    }
    return store;
  }

  /** The kernel event bus, or undefined in a container without one. */
  private events(): EventBus | undefined {
    return this.container.has(EVENTS) ? this.container.get(EVENTS) : undefined;
  }

  private templatesOrUndefined(): TemplateVersions | undefined {
    if (!this.versionStore && this.container.has(DB)) this.versionStore = new TemplateVersions(this.container.get(DB) as Db, () => this.events());
    return this.versionStore;
  }

  /** The suppression list (table `mail_suppressions`). Needs `db`. */
  get suppressions(): MailSuppressions {
    this.requireDb('mail.suppression.store', 'The suppression list needs the db module: install it and bind DB.');
    this.suppressionStore ??= new MailSuppressions(() => this.container.get(DB) as Db, () => this.events());
    return this.suppressionStore;
  }

  /** The mail outbox (table `mail_outbox`). Needs `db`. */
  get outbox(): MailOutbox {
    this.requireDb('mail.outbox.store', 'The mail outbox needs the db module: install it and bind DB.');
    // A transport without the `idempotency` capability refuses a key, so the key goes only to one that has it.
    const keyed = (m: MailMessage | TemplateMessage, key: string): MailMessage | TemplateMessage =>
      m.idempotencyKey === undefined && this.driver().supports('idempotency') ? { ...m, idempotencyKey: key } : m;
    this.outboxStore ??= new MailOutbox(() => this.container.get(DB) as Db, (m, key) => this.send(keyed(m, key)), this.settings.outbox, clockOf(this.container));
    return this.outboxStore;
  }

  private requireDb(code: string, message: string): void {
    if (!this.container.has(DB)) throw new LaunchwrightError(code, message, {});
  }

  /** Adds a hook that runs after each send that worked, for example to log or to count. */
  onSent(hook: SentHook): this {
    this.sentHooks.push(hook);
    return this;
  }

  /** `{ subject, html, text }` of a template in a locale. See `MailRenderer`. */
  render(templateId: string, locale: string, vars: TemplateVars = {}, opts: RenderOptions = {}): Promise<RenderedMail> {
    return this.renderer.render(templateId, locale, vars, opts);
  }

  /**
   * Sends a message, or renders and sends a template message, through the named transport or
   * the default one. With `db`, it first drops each address of the suppression list (a bulk
   * message, with `unsubscribe`, also drops the unsubscribed ones). With no `to` left it throws
   * `mail.recipient.suppressed`. Each `onSent` hook runs after the send.
   */
  async send(message: MailMessage | TemplateMessage, driver?: string): Promise<SendResult> {
    let outgoing: MailMessage;
    let template: string | undefined;
    if ('template' in message) {
      const { template: id, locale, vars, theme, tenantId, ...rest } = message;
      const rendered = await this.render(id, locale, vars ?? {}, {
        ...(theme !== undefined ? { theme } : {}),
        ...(tenantId !== undefined ? { tenantId } : {}),
      });
      outgoing = { ...rest, ...rendered };
      template = id;
    } else {
      outgoing = message;
    }
    outgoing = await this.unsuppressed(outgoing);
    const result = await this.driver(driver).send(outgoing);
    for (const hook of this.sentHooks) {
      try {
        await hook({ message: outgoing, result, ...(template !== undefined ? { template } : {}) });
      } catch (err) {
        // The mail left; a hook error must not make a caller send it again.
        this.logWarn('mail.sent_hook.failed', { driver: result.driver, error: err instanceof Error ? err.name : 'error' });
      }
    }
    return result;
  }

  /** The message without the suppressed addresses. Throws `mail.recipient.suppressed` with no `to` left. */
  private async unsuppressed(message: MailMessage): Promise<MailMessage> {
    if (!this.settings.suppressions.enabled || !this.container.has(DB)) return message;
    const fields = { to: list(message.to), cc: list(message.cc), bcc: list(message.bcc) };
    const all = [...fields.to, ...fields.cc, ...fields.bcc].map(emailOf).filter((e): e is string => e !== undefined);
    const blocked = await this.suppressions.blocked(all, message.unsubscribe !== undefined);
    if (blocked.size === 0) return message;
    const keep = (input: AddressInput[]) => input.filter((a) => !blocked.has(emailOf(a) ?? ''));
    const to = keep(fields.to);
    if (to.length === 0) {
      throw new LaunchwrightError('mail.recipient.suppressed', 'Every To address of the message is on the suppression list.', {
        context: { retryable: false, suppressed: blocked.size },
      });
    }
    const cc = keep(fields.cc);
    const bcc = keep(fields.bcc);
    return { ...message, to, ...(message.cc !== undefined ? { cc } : {}), ...(message.bcc !== undefined ? { bcc } : {}) };
  }

  private logWarn(msg: string, fields: Record<string, unknown>): void {
    if (this.container.has(LOGGER)) this.container.get(LOGGER).warn(msg, fields);
    else process.stderr.write(`${JSON.stringify({ level: 'warn', msg, ...fields })}\n`);
  }
}
