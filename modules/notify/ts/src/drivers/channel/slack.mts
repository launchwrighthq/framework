import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type Answer, byStatus, type Fetch, isAnswer, providerFetch, safeCode, send, webhookOf } from '../../services/http.mts';
import { CHANNEL_SPEC_VERSION, type Channel, type ChannelMessage, type ChannelRecipient, type ChannelResult, refuseMedia } from './contract.mts';

/** Config of the `slack` channel (incoming webhook). */
export const slackChannelConfig = z.strictObject({
  /** The webhook of address `default`. The URL holds a secret: it never goes into a log. */
  webhookUrl: z.url().refine((u) => u.startsWith('https://'), 'the webhook URL is https').optional(),
  timeoutMs: z.number().int().positive().default(10_000),
});
export type SlackChannelConfig = z.infer<typeof slackChannelConfig>;

/** Escapes the three characters that Slack mrkdwn reads as control characters. */
export function escapeSlack(s: string): string {
  return s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/**
 * A Slack incoming webhook. The address is a webhook URL, or `default` for `webhookUrl` of the
 * config. The text is mrkdwn: the title in bold, the text, and the action as a link. The driver
 * escapes `&`, `<` and `>`, so a payload cannot add a mention or a link. Slack answers `ok` as
 * text. 404 and 410 (`no_service`, `channel_is_archived`) are permanent and gone.
 */
export class SlackChannel extends BaseDriver implements Channel {
  readonly config: SlackChannelConfig;
  private readonly fetch: Fetch;

  constructor(cfg: Record<string, unknown>, deps: { fetch?: Fetch } = {}) {
    super('slack', CHANNEL_SPEC_VERSION, ['action']);
    this.config = slackChannelConfig.parse(cfg);
    this.fetch = deps.fetch ?? providerFetch;
  }

  async send(recipient: ChannelRecipient, message: ChannelMessage): Promise<ChannelResult> {
    const url = webhookOf(this.name, recipient.address, this.config.webhookUrl);
    const refused = refuseMedia(this, message);
    if (refused !== undefined) return refused;
    const parts = [
      message.title ? `*${escapeSlack(message.title)}*` : undefined,
      escapeSlack(message.text),
      message.action ? `<${message.action.url.replaceAll('|', '%7C').replaceAll('>', '%3E')}|${escapeSlack(message.action.label)}>` : undefined,
    ].filter((p): p is string => p !== undefined);
    const answer = await send(this.fetch, {
      method: 'POST',
      url,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: parts.join('\n'), ...message.providerOptions?.slack }),
      timeoutMs: this.config.timeoutMs,
    });
    return isAnswer(answer) ? resultOf(answer) : answer;
  }
}

function resultOf(a: Answer): ChannelResult {
  const code = safeCode(a.text.trim());
  if (a.status === 404 || a.status === 410) return { permanent: `HTTP ${a.status}${code ? ` ${code}` : ''}`, gone: true };
  return byStatus(a, code);
}
