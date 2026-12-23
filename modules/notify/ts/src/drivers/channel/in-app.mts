import type { Db } from '@launchwrighthq/db';
import { BaseDriver, z } from '@launchwrighthq/kernel';
import { inbox } from '../../schema.mts';
import { badAddress } from '../../services/http.mts';
import { CHANNEL_SPEC_VERSION, type Channel, type ChannelMessage, type ChannelRecipient, type ChannelResult, refuseMedia } from './contract.mts';

/** Config of the `in-app` channel. It has no keys. */
export const inAppChannelConfig = z.strictObject({});

/**
 * The in-app feed: one row in table `notify_inbox` per delivery. The address is the user id. The
 * row id is the delivery id, so a retry after a lost answer adds no second row. A database error
 * is a retry. Read the feed with `NOTIFY.inbox`.
 */
export class InAppChannel extends BaseDriver implements Channel {
  constructor(
    cfg: Record<string, unknown>,
    private readonly db: () => Db,
  ) {
    super('in-app', CHANNEL_SPEC_VERSION, ['action', 'inbox']);
    inAppChannelConfig.parse(cfg);
  }

  async send(recipient: ChannelRecipient, message: ChannelMessage): Promise<ChannelResult> {
    if (recipient.address !== recipient.userId) badAddress(this.name, 'the user id');
    const refused = refuseMedia(this, message);
    if (refused !== undefined) return refused;
    try {
      await this.db()
        .insert(inbox)
        .values({
          id: message.id,
          tenantId: recipient.tenantId,
          userId: recipient.userId,
          type: message.type,
          title: message.title ?? null,
          body: message.text,
          link: message.action?.url ?? null,
          data: message.data ?? null,
        })
        .onConflictDoNothing({ target: inbox.id });
    } catch (err) {
      return { retry: null, reason: `database: ${(err as Error)?.name ?? 'error'}` };
    }
    return { ok: true, id: message.id };
  }
}
