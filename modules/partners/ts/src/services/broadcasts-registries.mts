// The parts of partner broadcasts: the product registries (button destinations and art sources) and
// the ports to `broadcasts`. The ports are the part of `broadcasts` that `partners` calls, in its own
// shapes, so `partners` loads without that module; boot binds them when the app has it.
import type { Db } from '@launchwrighthq/db';
import { token, type z } from '@launchwrighthq/kernel';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import type { SQL } from 'drizzle-orm';

/** What a destination or an art source gets. */
export interface BroadcastContext {
  db: Db;
  tenantId: string;
  partnerId: string;
}

/** A place of the product that the button of a broadcast opens, such as a shop page. */
export interface BroadcastDestination {
  readonly name: string;
  readonly label: string;
  /** The address of the button: an `https:` URL or a path such as `/shop`. */
  url(ctx: BroadcastContext & { offer: { kind: string; fields: Record<string, unknown> } | null }): Promise<string>;
}

/** A source of art of the product: its brand art, a card or the art of an item. */
export interface BroadcastArtSource {
  readonly name: string;
  readonly label: string;
  /** True when the source needs the key of an item. */
  readonly keyed?: boolean;
  /** The address of the picture, or null when the source has none for the key. */
  resolve(ctx: BroadcastContext, key: string | null): Promise<string | null>;
}

/** One message of `broadcasts` in one locale. */
export interface BroadcastMessage {
  title?: string;
  text: string;
  html?: string;
  action?: { label: string; url: string };
  image?: string;
}

/** The words of a campaign: a message per locale and the fallback locale. */
export interface BroadcastWords {
  fallback: string;
  byLocale: Record<string, BroadcastMessage>;
}

export interface BroadcastAudience {
  criteria: Record<string, unknown>;
  scope?: { key: string; value: unknown };
}

/** A campaign of `broadcasts`, as `partners` reads it. */
export interface BroadcastCampaign {
  id: string;
  tenantId: string;
  name: string;
  state: string;
  channels: string[];
  audience: BroadcastAudience;
  words: BroadcastWords;
  sender: string | null;
  sendAt: Date | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  lastError: string | null;
}

export interface BroadcastFigures {
  sent: number;
  failed: number;
  pending: number;
  cancelled: number;
  opened: number;
  converted: number;
}

export interface CampaignInput {
  name: string;
  channels: string[];
  audience: BroadcastAudience;
  words: BroadcastWords;
  sender?: string | null;
  createdBy?: string | null;
}

/** The part of `BROADCASTS` of `broadcasts` that `partners` calls. */
export interface BroadcastCampaigns {
  readonly channels: readonly string[];
  create(tenantId: string, input: CampaignInput, opts?: { tx?: Db }): Promise<BroadcastCampaign>;
  get(tenantId: string, id: string): Promise<BroadcastCampaign>;
  update(tenantId: string, id: string, patch: Partial<Omit<CampaignInput, 'createdBy'>>, opts?: { tx?: Db }): Promise<BroadcastCampaign>;
  count(tenantId: string, audience: BroadcastAudience): Promise<number>;
  send(tenantId: string, id: string, opts?: { at?: Date; tx?: Db }): Promise<BroadcastCampaign>;
  stats(tenantId: string, id: string): Promise<{ recipients: number; unreached: number; totals: BroadcastFigures }>;
}

/** The scope of `broadcasts` that limits a campaign to the users of one partner. */
export interface PartnerScopeDef<V> {
  key: string;
  label: string;
  schema: z.ZodType<V>;
  where(value: V, ctx: { tenantId: string; now: Date }): SQL;
  live(value: V, ctx: { db: Db; tenantId: string }): Promise<boolean>;
}

/** The part of `BROADCAST_CRITERIA` of `broadcasts` that `partners` calls. */
export interface BroadcastCriteria {
  scope(def: PartnerScopeDef<any>): unknown;
  list(): Array<{ key: string; label: string; schema: unknown }>;
}

/** The part of `BROADCAST_MARKUP` of `broadcasts` that `partners` calls. */
export interface BroadcastMarkup {
  list(): Array<{ key: string; label: string; example: string }>;
  example(m: BroadcastMessage): BroadcastMessage;
}

/** The part of `BROADCAST_TRANSLATOR` of `broadcasts` that `partners` calls. */
export interface BroadcastTranslator {
  translate(message: BroadcastMessage, from: string, to: readonly string[]): Promise<Record<string, BroadcastMessage>>;
}

/** The parts of `broadcasts` in one app. `translator` and `markup` are absent without them. */
export interface BroadcastsPorts {
  campaigns: BroadcastCampaigns;
  criteria: BroadcastCriteria;
  markup?: BroadcastMarkup | undefined;
  translator?: BroadcastTranslator | undefined;
}

/** The button destinations of the product. A product registers them in `register()`, after `partnersProvider`. */
export const BROADCAST_DESTINATIONS = token<NamedRegistry<BroadcastDestination>>('partners.broadcast-destinations');
/** The art sources of the product. */
export const BROADCAST_ART_SOURCES = token<NamedRegistry<BroadcastArtSource>>('partners.broadcast-art');
/** The parts of `broadcasts`. Boot binds them when the app has that module; a test binds its own. */
export const PARTNER_BROADCAST_PORTS = token<BroadcastsPorts>('partners.broadcast-ports');
