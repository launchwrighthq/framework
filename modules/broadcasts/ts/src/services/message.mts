// The notify type of a campaign row. Each delivery row of a campaign carries the words that its
// reader gets, so a send renders the row alone. A link of the action carries the open mark of the
// row, so the open beacon of `notify` counts the open.
import { type AnyNotification, defineNotification, type Rendered } from '@launchwrighthq/notify';
import { z } from '@launchwrighthq/kernel';
import { messageSchema } from './words.mts';

/** The notify type of every campaign row. A reader turns broadcasts off per channel with this type. */
export const MESSAGE_TYPE = 'broadcasts.message';

export const messagePayload = z.object({
  campaignId: z.string(),
  /** The A/B group of the reader, or null. */
  group: z.string().nullable(),
  message: messageSchema,
  /** The sender of the campaign, such as one bot of a channel with many. Absent: the channel default. */
  sender: z.string().min(1).max(200).optional(),
});
export type MessagePayload = z.infer<typeof messagePayload>;

/**
 * The definition of `broadcasts.message` for `channels`. It carries an unsubscribe link, and
 * `conversion` when config `broadcasts.conversion` names an event. The picture of a message goes as a
 * photo on `telegram`, and as a link preview when Telegram refuses the picture. Every other channel gets it as `data.image` only, because it refuses `media`.
 */
export function messageNotification(channels: readonly string[], conversion?: { event: string; withinHours: number }): AnyNotification {
  const render = (p: MessagePayload, ctx: { track(url: string): string }): Rendered => ({
    ...(p.message.title !== undefined ? { title: p.message.title } : {}),
    text: p.message.text,
    ...(p.message.html !== undefined ? { html: p.message.html } : {}),
    ...(p.message.action !== undefined ? { action: { label: p.message.action.label, url: ctx.track(p.message.action.url) } } : {}),
    data: { campaignId: p.campaignId, ...(p.message.image !== undefined ? { image: p.message.image } : {}), ...(p.sender !== undefined ? { sender: p.sender } : {}) },
  });
  const renderPhoto: typeof render = (p, ctx) => ({ ...render(p, ctx), ...(p.message.image !== undefined ? { media: { kind: 'photo', url: p.message.image } } : {}) });
  return defineNotification<MessagePayload>({
    type: MESSAGE_TYPE,
    schema: messagePayload,
    channels: Object.fromEntries(channels.map((c) => [c, c === 'telegram' ? renderPhoto : render])),
    defaults: {},
    digestible: false,
    unsubscribe: true,
    ...(conversion !== undefined ? { conversion } : {}),
  });
}
