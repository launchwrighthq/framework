// The campaigns: start, expand, hold, cancel and stats, with the states, the cursor
// and the idempotency key per recipient.
//
// A send runs as a chain of `broadcasts.expand` jobs. Each job reads one page of the audience after
// the cursor and, in one transaction, writes the delivery rows through `notify.campaigns`, the
// recipient rows, the new cursor and the next job. A job whose cursor is not the cursor of the
// campaign writes nothing, so a second job of one page, a job after a restart or a job of a paused
// campaign sends nothing twice. The unique index of `notify_deliveries` on source, user, channel
// and address is the last guard.
import type { Db, WriteOptions } from '@launchwrighthq/db';
import type { Clock, EventBus, Logger } from '@launchwrighthq/kernel';
import type { NotifyService } from '@launchwrighthq/notify';
import type { BroadcastsConfig } from '../config.mts';
import type { CampaignRow, CampaignState } from '../schema.mts';
import type { AudienceRegistry, AudienceSpec } from './audience.mts';
import { CampaignSending } from './campaign-sending.mts';
import { CampaignStatsReader } from './campaign-stats.mts';
import { CampaignStore } from './campaign-store.mts';
import type { CampaignGroups } from './groups.mts';
import type { MarkupRegistry } from './markup.mts';
import type { PageStepRegistry } from './page-steps.mts';
import type { Words } from './words.mts';

export { CAMPAIGN_PAGE, CANCELLED } from './campaign-store.mts';

export interface CampaignInput {
  name: string;
  channels: string[];
  audience: AudienceSpec;
  words: Words;
  abtest?: string | null;
  groupWords?: Record<string, Words> | null;
  /** The sender of the rows (`data.sender`), such as one bot of a channel. Null: the channel default. */
  sender?: string | null;
  /**
   * The planned send time, kept while the campaign is a draft. It starts nothing: `send` with `at`
   * schedules the campaign. An update with null clears it.
   */
  sendAt?: Date | null;
  createdBy?: string | null;
}

export interface CampaignQuery {
  state?: CampaignState;
  /** 1 or more. Default 1. */
  page?: number;
  /** 1 to 100. Default 25. */
  pageSize?: number;
  /** @deprecated Use `page` and `pageSize`. A query with `limit` or `offset` pages by them, for one release. */
  limit?: number;
  /** @deprecated Use `page` and `pageSize`. Default 0. */
  offset?: number;
}


/** Sent, failed, pending, opened and converted of one slice of the delivery rows. */
export interface Figures {
  sent: number;
  failed: number;
  pending: number;
  cancelled: number;
  opened: number;
  converted: number;
}

export interface GroupStats extends Figures {
  /** The A/B group, or null for a campaign without a test. */
  group: string | null;
  /** The people of the group. */
  recipients: number;
  /** Of `recipients`, the people with no address on any channel of the campaign. */
  unreached: number;
}

export interface CampaignStats {
  state: CampaignState;
  recipients: number;
  unreached: number;
  totals: Figures;
  groups: GroupStats[];
  channels: Array<Figures & { channel: string }>;
}

/** What the next page job does: `page` wrote a page, `end` found no more people. */
export type ExpandOutcome = 'page' | 'end' | 'stopped' | 'stale';

export interface CampaignDeps {
  db: () => Db;
  notify: () => NotifyService;
  criteria: AudienceRegistry;
  /** The markup tokens that a page job fills per reader. Absent: the words go out as written. */
  markup?: MarkupRegistry;
  /** The steps that run in the transaction of each page. */
  steps?: PageStepRegistry;
  settings: BroadcastsConfig;
  groups: () => CampaignGroups | undefined;
  /** Adds job `broadcasts.expand` of one page in `tx`. */
  dispatchPage: (tx: Db, campaignId: string, cursor: string | null, tenantId: string, runAt?: Date) => Promise<void>;
  clock?: Clock;
  log?: Logger;
  /** The bus that gets the events of `events.mts` after each change commits. */
  events?: Pick<EventBus, 'emit'>;
}

/** The campaigns of the app (token `BROADCASTS`). Every method works in one tenant. */
export class CampaignService {
  private readonly store: CampaignStore;
  private readonly sending: CampaignSending;
  private readonly figures: CampaignStatsReader;

  constructor(deps: CampaignDeps) {
    this.store = new CampaignStore(deps);
    this.sending = new CampaignSending(this.store);
    this.figures = new CampaignStatsReader(this.store);
  }

  /** The channels that a campaign may use: config `broadcasts.channels`. */
  get channels(): readonly string[] {
    return this.store.deps.settings.channels;
  }

  create(tenantId: string, input: CampaignInput, opts: WriteOptions = {}): Promise<CampaignRow> {
    return this.store.create(tenantId, input, opts);
  }

  /** The campaign of the tenant. Throws 404 `broadcasts.campaign.unknown`. */
  get(tenantId: string, id: string): Promise<CampaignRow> {
    return this.store.get(tenantId, id);
  }

  /** The campaigns of the tenant, newest first, one page at a time. */
  list(tenantId: string, q: CampaignQuery = {}): Promise<{ rows: CampaignRow[]; total: number }> {
    return this.store.list(tenantId, q);
  }

  /** Changes a draft or a scheduled campaign. A scheduled one moves back to `draft`. */
  update(tenantId: string, id: string, patch: Partial<Omit<CampaignInput, 'createdBy'>>, opts: WriteOptions = {}): Promise<CampaignRow> {
    return this.store.update(tenantId, id, patch, opts);
  }

  /** Deletes a draft or a cancelled campaign. */
  remove(tenantId: string, id: string, opts: WriteOptions = {}): Promise<void> {
    return this.store.remove(tenantId, id, opts);
  }

  /** The people in an audience now: the live count of the composer. */
  count(tenantId: string, audience: AudienceSpec): Promise<number> {
    return this.store.count(tenantId, audience);
  }

  /** Sends a draft or a scheduled campaign. `at` in the future schedules it. */
  send(tenantId: string, id: string, opts: { at?: Date } & WriteOptions = {}): Promise<CampaignRow> {
    return this.sending.send(tenantId, id, opts);
  }

  /** Starts each scheduled campaign whose time came. Gives the campaigns started. */
  startDue(): Promise<number> {
    return this.sending.startDue();
  }

  /** Stops a sending campaign until `resume`. */
  pause(tenantId: string, id: string, opts: WriteOptions = {}): Promise<CampaignRow> {
    return this.sending.pause(tenantId, id, opts);
  }

  /** Sends a paused campaign again. */
  resume(tenantId: string, id: string, opts: WriteOptions = {}): Promise<CampaignRow> {
    return this.sending.resume(tenantId, id, opts);
  }

  /** Ends a campaign for good. Its pending rows end as failed with reason `broadcasts.cancelled`. */
  cancel(tenantId: string, id: string, opts: WriteOptions = {}): Promise<CampaignRow> {
    return this.sending.cancel(tenantId, id, opts);
  }

  /** Writes the page of a sending campaign after `cursor` (job `broadcasts.expand`). */
  expand(campaignId: string, cursor: string | null): Promise<ExpandOutcome> {
    return this.sending.expand(campaignId, cursor);
  }

  /** Marks a sending campaign `done` when its audience ended and no row of it is pending. */
  finishIfDone(campaignId: string): Promise<boolean> {
    return this.sending.finishIfDone(campaignId);
  }

  /** The repair pass of job `broadcasts.resume`. */
  repair(): Promise<{ pages: number; rows: number; done: number }> {
    return this.sending.repair();
  }

  /** Sent, failed, pending, opened and converted per campaign, per A/B group and per channel. */
  stats(tenantId: string, id: string): Promise<CampaignStats> {
    return this.figures.stats(tenantId, id);
  }
}
