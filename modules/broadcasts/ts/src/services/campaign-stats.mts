// The stats of `CampaignService`: the delivery figures of one campaign per A/B group and channel.
import { deliveries } from '@launchwrighthq/notify';
import { and, eq, sql } from 'drizzle-orm';
import { type CampaignState, recipients } from '../schema.mts';
import { CANCELLED, type CampaignStore } from './campaign-store.mts';
import type { CampaignStats, Figures, GroupStats } from './campaigns.mts';

const zero = (): Figures => ({ sent: 0, failed: 0, pending: 0, cancelled: 0, opened: 0, converted: 0 });

function add(into: Figures, from: Figures): void {
  into.sent += from.sent;
  into.failed += from.failed;
  into.pending += from.pending;
  into.cancelled += from.cancelled;
  into.opened += from.opened;
  into.converted += from.converted;
}

/** Reads the figures of a campaign. */
export class CampaignStatsReader {
  constructor(private readonly store: CampaignStore) {}

  /** Sent, failed, pending, opened and converted per campaign, per A/B group and per channel. */
  async stats(tenantId: string, id: string): Promise<CampaignStats> {
    const row = await this.store.get(tenantId, id);
    const figures = {
      sent: sql<number>`count(*) filter (where ${deliveries.state} = 'sent')::int`,
      failed: sql<number>`count(*) filter (where ${deliveries.state} = 'failed' and ${deliveries.lastError} is distinct from ${CANCELLED})::int`,
      pending: sql<number>`count(*) filter (where ${deliveries.state} = 'pending')::int`,
      cancelled: sql<number>`count(*) filter (where ${deliveries.state} = 'failed' and ${deliveries.lastError} = ${CANCELLED})::int`,
      opened: sql<number>`count(*) filter (where ${deliveries.openedAt} is not null)::int`,
      converted: sql<number>`count(*) filter (where ${deliveries.convertedAt} is not null)::int`,
    };
    const rows = await this.store.db
      .select({ group: recipients.groupName, channel: deliveries.channel, ...figures })
      .from(deliveries)
      .leftJoin(recipients, and(eq(recipients.campaignId, deliveries.campaignId), eq(recipients.userId, deliveries.userId)))
      .where(eq(deliveries.campaignId, id))
      .groupBy(recipients.groupName, deliveries.channel);
    const people = await this.store.db
      .select({ group: recipients.groupName, n: sql<number>`count(*)::int`, unreached: sql<number>`count(*) filter (where not ${recipients.reached})::int` })
      .from(recipients)
      .where(eq(recipients.campaignId, id))
      .groupBy(recipients.groupName);
    const totals = zero();
    const byGroup = new Map<string | null, GroupStats>();
    const byChannel = new Map<string, Figures & { channel: string }>();
    const groupOf = (g: string | null): GroupStats => {
      let s = byGroup.get(g);
      if (s === undefined) {
        s = { group: g, recipients: 0, unreached: 0, ...zero() };
        byGroup.set(g, s);
      }
      return s;
    };
    for (const p of people) {
      const s = groupOf(p.group);
      s.recipients = Number(p.n);
      s.unreached = Number(p.unreached);
    }
    for (const r of rows) {
      const f: Figures = { sent: Number(r.sent), failed: Number(r.failed), pending: Number(r.pending), cancelled: Number(r.cancelled), opened: Number(r.opened), converted: Number(r.converted) };
      add(totals, f);
      add(groupOf(r.group), f);
      let ch = byChannel.get(r.channel);
      if (ch === undefined) {
        ch = { channel: r.channel, ...zero() };
        byChannel.set(r.channel, ch);
      }
      add(ch, f);
    }
    const groups = [...byGroup.values()].sort((a, b) => String(a.group).localeCompare(String(b.group)));
    return {
      state: row.state as CampaignState,
      recipients: groups.reduce((n, g) => n + g.recipients, 0),
      unreached: groups.reduce((n, g) => n + g.unreached, 0),
      totals,
      groups,
      channels: [...byChannel.values()].sort((a, b) => a.channel.localeCompare(b.channel)),
    };
  }
}
