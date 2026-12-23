// The render of a delivery row: one type or a digest, the open mark of tracked links and the
// unsubscribe link.
import type { Messages, MessageValues } from '@launchwrighthq/i18n';
import { errorCode, LaunchwrightError, type Logger, z } from '@launchwrighthq/kernel';
import type { NotifyConfig } from '../config.mts';
import type { ChannelMessage, Rendered } from '../drivers/channel/contract.mts';
import { DIGEST_TYPE, type NotificationCatalog, type RenderContext } from './catalog.mts';
import type { DeliveryRow } from './deliveries.mts';
import { isSafeLink } from './links.mts';
import { unsubscribeToken } from './unsubscribe.mts';

/** One rendered item of a digest. */
export interface DigestEntry {
  type: string;
  rendered: Rendered;
  at: Date;
}

/** Joins the rendered items of one digest into one message. */
export type DigestRenderer = (entries: DigestEntry[], ctx: RenderContext & { mode: 'hourly' | 'daily' }) => Rendered | Promise<Rendered>;

/** The default digest: a count title and one line per item. */
export const defaultDigest: DigestRenderer = (entries) => ({
  title: entries.length === 1 ? '1 new notification' : `${entries.length} new notifications`,
  text: entries.map((e) => (e.rendered.title ? `${e.rendered.title}: ${e.rendered.text}` : e.rendered.text)).join('\n'),
});

const digestPayload = z.object({
  mode: z.enum(['hourly', 'daily']),
  items: z.array(z.object({ type: z.string(), payload: z.unknown(), at: z.string() })),
});

const mediaKind = z.enum(['photo', 'video', 'animation']);

const rendered = z.object({
  title: z.string().optional(),
  text: z.string(),
  html: z.string().optional(),
  action: z.object({ label: z.string().min(1), url: z.string().min(1).refine(isSafeLink, { message: 'must be an http or https URL or a path such as /a' }) }).optional(),
  media: z
    .union([z.strictObject({ kind: mediaKind, url: z.url({ protocol: /^https?$/ }) }), z.strictObject({ kind: mediaKind, fileId: z.string().min(1) })])
    .optional(),
  template: z.object({ id: z.string().min(1), vars: z.record(z.string(), z.unknown()).optional() }).optional(),
  data: z.record(z.string(), z.unknown()).optional(),
  providerOptions: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
});

export interface RendererDeps {
  settings: NotifyConfig;
  catalog: NotificationCatalog;
  messages: () => Messages | undefined;
  log: () => Logger | undefined;
}

export class MessageRenderer {
  digestRenderer: DigestRenderer = defaultDigest;

  constructor(private readonly deps: RendererDeps) {}

  /**
   * Renders the message of a row, or null when the renderer gave none. Throws for an unknown type, a
   * payload that fails its schema, or a bad render.
   */
  async render(row: DeliveryRow): Promise<ChannelMessage | null> {
    const digest = row.type === DIGEST_TYPE;
    const unsubscribeUrl = digest ? undefined : this.unsubscribeUrl(row.userId, row.tenantId, row.type);
    const base = {
      locale: row.locale,
      userId: row.userId,
      tenantId: row.tenantId,
      channel: row.channel,
      track: (url: string) => (digest || row.openMark === null ? url : this.track(url, row.openMark)),
      ...(unsubscribeUrl !== undefined ? { unsubscribeUrl } : {}),
    };
    const out = digest ? await this.renderDigest(row, base) : await this.renderOne(row.type, row.payload, base);
    if (out === null) return null;
    return { ...out, id: row.id, type: row.type, ...(unsubscribeUrl !== undefined ? { unsubscribeUrl } : {}), ...(row.sourceKind === 'broadcast' ? { bulk: true } : {}) };
  }

  /** `url` with the open mark in the query (`lw_n=<mark>`). A relative URL stays relative. */
  track(url: string, mark: string): string {
    if (!isSafeLink(url)) throw new LaunchwrightError('notify.link.unsafe', 'A tracked link must be an http or https URL or a path such as /a.');
    const param = this.deps.settings.openTracking.param;
    const hash = url.indexOf('#');
    const head = hash < 0 ? url : url.slice(0, hash);
    const tail = hash < 0 ? '' : url.slice(hash);
    return `${head}${head.includes('?') ? '&' : '?'}${param}=${encodeURIComponent(mark)}${tail}`;
  }

  /**
   * The unsubscribe link of a type for a user, or undefined when the type has none, or config
   * `notify.unsubscribe.secret` or `baseUrl` is not set.
   */
  unsubscribeUrl(userId: string, tenantId: string | null, type: string): string | undefined {
    const { secret, baseUrl, path } = this.deps.settings.unsubscribe;
    const { catalog } = this.deps;
    if (secret === undefined || baseUrl === undefined || !catalog.has(type) || !catalog.hasUnsubscribe(catalog.get(type))) return undefined;
    return `${baseUrl.replace(/\/+$/, '')}${path}/${unsubscribeToken(secret, { userId, tenantId, type })}`;
  }

  /** A translator in `locale` after loading `namespaces`. */
  private async translator(locale: string, namespaces: string[] = []): Promise<RenderContext['t']> {
    const messages = this.deps.messages();
    if (messages === undefined) {
      return (key) => {
        throw new LaunchwrightError('notify.i18n.missing', `ctx.t("${key}") needs the i18n module. Add i18nProvider to the app.`, { context: { key } });
      };
    }
    for (const ns of namespaces) await messages.loadNamespace(locale, ns);
    return (key, values) => messages.t(locale, key, values as MessageValues | undefined);
  }

  private async renderOne(type: string, payload: unknown, base: Omit<RenderContext, 't'>): Promise<Rendered | null> {
    const def = this.deps.catalog.get(type);
    const renderer = def.channels[base.channel];
    if (!renderer) throw new LaunchwrightError('notify.render.channel', `Notification "${type}" has no renderer for channel "${base.channel}".`, { context: { type } });
    const t = await this.translator(base.locale, def.namespaces);
    const value = await renderer(def.schema.parse(payload), { ...base, t });
    if (value === null) return null;
    const checked = rendered.safeParse(value);
    if (!checked.success) {
      throw new LaunchwrightError('notify.render.invalid', `The ${base.channel} renderer of "${type}" gave no text or a bad field.`, { cause: checked.error, context: { type } });
    }
    return value;
  }

  /** The message of a digest, or null when every item gave null. An item that gave null is left out. */
  private async renderDigest(row: DeliveryRow, base: Omit<RenderContext, 't'>): Promise<Rendered | null> {
    const body = digestPayload.parse(row.payload);
    const entries: DigestEntry[] = [];
    let failed = 0;
    for (const item of body.items) {
      try {
        const value = await this.renderOne(item.type, item.payload, base);
        if (value !== null) entries.push({ type: item.type, rendered: value, at: new Date(item.at) });
      } catch (err) {
        failed += 1;
        this.deps.log()?.warn('notify.digest.item_failed', { type: item.type, channel: row.channel, delivery: row.id, error: errorCode(err) });
      }
    }
    if (entries.length === 0 && failed === 0) return null;
    if (entries.length === 0) throw new LaunchwrightError('notify.digest.empty', 'No item of the digest could be rendered.', { context: { delivery: row.id } });
    const value = await this.digestRenderer(entries, { ...base, t: await this.translator(base.locale), mode: body.mode });
    return rendered.parse(value) as Rendered;
  }
}
