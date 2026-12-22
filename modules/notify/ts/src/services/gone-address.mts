// What notify does with an address that a channel or a push receipt reports as gone.
import type { Db } from '@launchwrighthq/db';
import { outbox } from '@launchwrighthq/queue';
import { addressGone } from '../events.mts';
import type { ChannelManager } from './channels.mts';
import type { DeliveryRow } from './deliveries.mts';
import type { Subscriptions } from './subscriptions.mts';

/**
 * Deletes the address of `row` when its channel has subscriptions, and writes `notify.address_gone`,
 * both in `tx`. With `sentAt`, the news is about a send in the past: a device that saved the address
 * again after it keeps its row, and no event goes out.
 */
export async function dropGoneAddress(
  tx: Db,
  parts: { channels: ChannelManager; subscriptions: Subscriptions },
  row: Pick<DeliveryRow, 'id' | 'userId' | 'tenantId' | 'channel' | 'address'>,
  sentAt?: Date,
): Promise<void> {
  if (parts.channels.driver(row.channel).supports('subscriptions')) {
    // `within` puts the `notify.subscription_removed` row of the delete in this transaction.
    await outbox.within(tx, () => parts.subscriptions.unsubscribe(row.channel, row.address, tx, sentAt), { tenantId: row.tenantId });
    if (sentAt !== undefined && (await parts.subscriptions.holds(row.channel, row.address, tx))) return;
  }
  await outbox.write(tx, { name: addressGone.name, payload: { userId: row.userId, channel: row.channel, deliveryId: row.id }, tenantId: row.tenantId });
}
