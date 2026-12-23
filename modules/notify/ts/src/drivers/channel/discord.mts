import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type Answer, byStatus, type Fetch, isAnswer, providerFetch, safeCode, send, webhookOf } from '../../services/http.mts';
import { CHANNEL_SPEC_VERSION, type Channel, type ChannelMessage, type ChannelRecipient, type ChannelResult, refuseMedia } from './contract.mts';

/** Config of the `discord` channel (webhook). */
export const discordChannelConfig = z.strictObject({
  /** The webhook of address `default`. The URL holds a secret: it never goes into a log. */
  webhookUrl: z.url().refine((u) => u.startsWith('https://'), 'the webhook URL is https').optional(),
  /** The name that Discord shows as the sender. Default: the name of the webhook. */
  username: z.string().min(1).max(80).optional(),
  timeoutMs: z.number().int().positive().default(10_000),
});
export type DiscordChannelConfig = z.infer<typeof discordChannelConfig>;

const CONTENT_MAX = 2000;
const DESCRIPTION_MAX = 4096;
const TITLE_MAX = 256;

const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/**
 * A Discord webhook (`POST <webhook>?wait=true`). The address is a webhook URL, or `default` for
 * `webhookUrl` of the config. A message with a title or an action goes as one embed. Else the
 * text goes as `content`. `allowed_mentions` is empty, so a payload cannot ping `@everyone`.
 * 429 gives `{ retry: retry_after * 1000 }`. 404 (a deleted webhook) is permanent and gone.
 */
export class DiscordChannel extends BaseDriver implements Channel {
  readonly config: DiscordChannelConfig;
  private readonly fetch: Fetch;

  constructor(cfg: Record<string, unknown>, deps: { fetch?: Fetch } = {}) {
    super('discord', CHANNEL_SPEC_VERSION, ['action']);
    this.config = discordChannelConfig.parse(cfg);
    this.fetch = deps.fetch ?? providerFetch;
  }

  async send(recipient: ChannelRecipient, message: ChannelMessage): Promise<ChannelResult> {
    const url = new URL(webhookOf(this.name, recipient.address, this.config.webhookUrl));
    const refused = refuseMedia(this, message);
    if (refused !== undefined) return refused;
    url.searchParams.set('wait', 'true');
    const rich = message.title !== undefined || message.action !== undefined;
    const body = {
      ...(rich
        ? {
            embeds: [
              {
                ...(message.title ? { title: cut(message.title, TITLE_MAX) } : {}),
                description: cut(message.action ? `${message.text}\n\n${message.action.label}` : message.text, DESCRIPTION_MAX),
                ...(message.action ? { url: message.action.url } : {}),
              },
            ],
          }
        : { content: cut(message.text, CONTENT_MAX) }),
      ...(this.config.username ? { username: this.config.username } : {}),
      allowed_mentions: { parse: [] },
      ...message.providerOptions?.discord,
    };
    const answer = await send(this.fetch, {
      method: 'POST',
      url: url.toString(),
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
      timeoutMs: this.config.timeoutMs,
    });
    return isAnswer(answer) ? resultOf(answer) : answer;
  }
}

function resultOf(a: Answer): ChannelResult {
  const d = (a.json ?? {}) as { id?: unknown; code?: unknown; retry_after?: unknown };
  if (a.status === 200 || a.status === 204) return typeof d.id === 'string' ? { ok: true, id: d.id } : { ok: true };
  const code = safeCode(d.code);
  if (a.status === 429 && typeof d.retry_after === 'number' && d.retry_after >= 0) {
    return { retry: Math.ceil(d.retry_after * 1000), reason: `HTTP 429${code ? ` ${code}` : ''}` };
  }
  if (a.status === 404) return { permanent: `HTTP 404${code ? ` ${code}` : ''} webhook gone`, gone: true };
  return byStatus(a, code);
}
