// The stored campaigns of `CampaignService`: the checks of a campaign and its rows, by tenant.
import { type Db, pageWindow, withTx, type WriteOptions } from '@launchwrighthq/db';
import { HttpError } from '@launchwrighthq/http';
import { type Clock, type EventDef, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { and, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { type CampaignChangedPayload, campaignCreated, campaignDeleted, campaignUpdated } from '../events.mts';
import { type CampaignRow, type CampaignState, campaigns } from '../schema.mts';
import type { AudienceSpec } from './audience.mts';
import { keepScope } from './audience-scope.mts';
import type { CampaignDeps, CampaignInput, CampaignQuery } from './campaigns.mts';

/** The reason of a row that a cancel ended. The stats count it apart from a failed send. */
export const CANCELLED = 'broadcasts.cancelled';

/** The page size limits of the campaign list: 1 to 100, default 25. */
export const CAMPAIGN_PAGE = { max: 100 } as const;

/** The limit and the offset of one page. Throws `db.page.invalid` for a page size outside 1 to 100. */
function campaignWindow(q: CampaignQuery): { limit: number; offset: number } {
  if (q.limit === undefined && q.offset === undefined) return pageWindow(q, CAMPAIGN_PAGE);
  return { limit: pageWindow(q.limit === undefined ? {} : { pageSize: q.limit }, CAMPAIGN_PAGE).limit, offset: q.offset ?? 0 };
}

export const EDITABLE: readonly CampaignState[] = ['draft', 'scheduled'];
export const CANCELLABLE: readonly CampaignState[] = ['draft', 'scheduled', 'sending', 'paused'];

/** A page job whose campaign changed under it. The page rolls back. */
export class StalePage extends LaunchwrightError {
  constructor(id: string) {
    super('broadcasts.page.stale', `Campaign ${id} changed while a page was written.`, { context: { id } });
  }
}

export function stateError(row: CampaignRow, action: string): HttpError {
  return new HttpError(409, 'broadcasts.campaign.state', `Campaign ${row.id} is ${row.state}; it cannot ${action}.`, { context: { id: row.id, state: row.state } });
}

/** The campaign rows of the tenants, and the checks of a new or changed campaign. */
export class CampaignStore {
  readonly clock: Clock;

  constructor(readonly deps: CampaignDeps) {
    this.clock = deps.clock ?? systemClock;
  }

  get db(): Db {
    return this.deps.db();
  }

  /** Emits `event` for a campaign whose change committed, and gives the row back. */
  async changed(event: EventDef<CampaignChangedPayload>, row: CampaignRow): Promise<CampaignRow> {
    await this.deps.events?.emit(event, { campaignId: row.id, tenantId: row.tenantId, name: row.name, state: row.state as CampaignState }, { tx: this.db });
    return row;
  }

  /** Checks channels, audience, test and group words. Throws 400 with a `broadcasts.*` code. */
  check(tenantId: string, input: Pick<CampaignInput, 'channels' | 'audience' | 'abtest' | 'groupWords'>): AudienceSpec {
    const unknown = input.channels.filter((c) => !this.deps.settings.channels.includes(c));
    if (input.channels.length === 0 || unknown.length > 0) {
      throw new HttpError(400, 'broadcasts.channel.unknown', `A campaign channel must be one of broadcasts.channels (${this.deps.settings.channels.join(', ')}).`, { context: { channels: unknown } });
    }
    const audience = this.deps.criteria.check(input.audience, tenantId);
    if (input.abtest !== undefined && input.abtest !== null) {
      const groups = this.deps.groups();
      if (groups === undefined) throw new HttpError(400, 'broadcasts.abtest.unavailable', 'A campaign A/B test needs the abtests module or a BROADCAST_GROUPS binding.');
      if (!groups.has(input.abtest)) throw new HttpError(400, 'broadcasts.abtest.unknown', `No A/B test "${input.abtest}".`, { context: { test: input.abtest } });
      const extra = Object.keys(input.groupWords ?? {}).filter((g) => !groups.groups(input.abtest as string).includes(g));
      if (extra.length > 0) throw new HttpError(400, 'broadcasts.abtest.group', `Test "${input.abtest}" has no group ${extra.join(', ')}.`, { context: { groups: extra } });
    } else if (input.groupWords !== undefined && input.groupWords !== null && Object.keys(input.groupWords).length > 0) {
      throw new HttpError(400, 'broadcasts.abtest.group', 'Group words need an A/B test.');
    }
    return audience;
  }

  async create(tenantId: string, input: CampaignInput, opts: WriteOptions = {}): Promise<CampaignRow> {
    if (opts.tx) return withTx(this, opts.tx).create(tenantId, input);
    const audience = this.check(tenantId, input);
    const [row] = await this.db
      .insert(campaigns)
      .values({
        tenantId,
        name: input.name,
        channels: input.channels,
        audience,
        words: input.words,
        abtest: input.abtest ?? null,
        groupWords: input.groupWords ?? null,
        sender: input.sender ?? null,
        sendAt: input.sendAt ?? null,
        createdBy: input.createdBy ?? null,
      })
      .returning();
    return this.changed(campaignCreated, row as CampaignRow);
  }

  /** The campaign of the tenant. Throws 404 `broadcasts.campaign.unknown`. */
  async get(tenantId: string, id: string): Promise<CampaignRow> {
    const [row] = await this.db
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.tenantId, tenantId), eq(campaigns.id, id)));
    if (!row) throw new HttpError(404, 'broadcasts.campaign.unknown', `No campaign has id ${id}.`, { context: { id } });
    return row;
  }

  /** The campaigns of the tenant, newest first, one page at a time. */
  async list(tenantId: string, q: CampaignQuery = {}): Promise<{ rows: CampaignRow[]; total: number }> {
    const where = and(eq(campaigns.tenantId, tenantId), q.state === undefined ? undefined : eq(campaigns.state, q.state));
    const { limit, offset } = campaignWindow(q);
    const rows = await this.db
      .select()
      .from(campaigns)
      .where(where)
      .orderBy(desc(campaigns.createdAt), desc(campaigns.id))
      .limit(limit)
      .offset(offset);
    const [n] = await this.db.select({ n: count() }).from(campaigns).where(where);
    return { rows, total: Number(n?.n ?? 0) };
  }

  /**
   * Changes a draft or a scheduled campaign. Another state gives 409 `broadcasts.campaign.state`.
   * A change of a scheduled campaign moves it back to `draft`, so a holder of `broadcasts.send`
   * schedules the changed words and audience again. It has no send time then, unless the patch gives
   * `sendAt`. A draft keeps its planned `sendAt`. The scope of the audience
   * stays unless the patch gives a new value of the same scope (`keepScope`).
   */
  async update(tenantId: string, id: string, patch: Partial<Omit<CampaignInput, 'createdBy'>>, opts: WriteOptions = {}): Promise<CampaignRow> {
    if (opts.tx) return withTx(this, opts.tx).update(tenantId, id, patch);
    const row = await this.get(tenantId, id);
    if (!EDITABLE.includes(row.state as CampaignState)) throw stateError(row, 'change');
    const scope = keepScope(row.audience.scope, patch.audience?.scope);
    const merged = {
      channels: patch.channels ?? row.channels,
      audience: patch.audience === undefined ? row.audience : { criteria: patch.audience.criteria, ...(scope !== undefined ? { scope } : {}) },
      abtest: patch.abtest === undefined ? row.abtest : patch.abtest,
      groupWords: patch.groupWords === undefined ? row.groupWords : patch.groupWords,
    };
    const audience = this.check(tenantId, merged);
    const [updated] = await this.db
      .update(campaigns)
      .set({
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.words !== undefined ? { words: patch.words } : {}),
        channels: merged.channels,
        audience,
        abtest: merged.abtest,
        groupWords: merged.groupWords,
        ...(patch.sender !== undefined ? { sender: patch.sender } : {}),
        state: 'draft',
        // The state of the row at the write decides, so a send that scheduled the draft after the read leaves no time here.
        sendAt: patch.sendAt === undefined ? sql`case when ${campaigns.state} = 'draft' then ${campaigns.sendAt} end` : patch.sendAt,
      })
      .where(and(eq(campaigns.id, id), inArray(campaigns.state, [...EDITABLE])))
      .returning();
    if (!updated) throw stateError(await this.get(tenantId, id), 'change');
    return this.changed(campaignUpdated, updated);
  }

  /** Deletes a draft or a cancelled campaign. */
  async remove(tenantId: string, id: string, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).remove(tenantId, id);
    const row = await this.get(tenantId, id);
    const gone = await this.db
      .delete(campaigns)
      .where(and(eq(campaigns.id, id), inArray(campaigns.state, ['draft', 'cancelled'])))
      .returning({ id: campaigns.id });
    if (gone.length === 0) throw stateError(row, 'be deleted');
    await this.changed(campaignDeleted, row);
  }

  /** The people in an audience now: the live count of the composer. */
  async count(tenantId: string, audience: AudienceSpec): Promise<number> {
    return this.deps.criteria.count(this.db, audience, tenantId, this.clock.date());
  }
}
