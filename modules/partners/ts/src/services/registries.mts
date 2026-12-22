// The product rules of the partner program: content targets, offers, goal conditions, fact kinds,
// funnels, user columns, payment labels and usage counters. Each registry refuses a second entry of one name with
// `partners.<what>.duplicate`. A product registers its entries in `register()` after
// `partnersProvider`, so no module holds a product word. Each callback that gets a `tenantId` runs as
// that tenant, so its queries on tenant tables need no `asTenant`.
import type { Db } from '@launchwrighthq/db';
import type { z } from '@launchwrighthq/kernel';
import { NamedRegistry } from '@launchwrighthq/referrals';

/** A content target of a link: what the link opens instead of the main page. */
export interface TargetRef {
  /** The name of the content target kind. */
  kind: string;
  /** The key of the item in the product, such as its id. */
  key: string;
  /** A place inside the item, in the unit of `position.label`, such as seconds. */
  position?: number | undefined;
}

/** What the console shows of one item. */
export interface TargetView {
  key: string;
  title: string;
  /** An image address, or null. */
  art: string | null;
}

/** The facts that a reader of content progress gets. */
export interface ContentContext {
  db: Db;
  tenantId: string;
  userId: string;
}

export interface ContentTarget {
  readonly name: string;
  readonly label: string;
  /** The place inside an item that a link may name, or undefined when a target has none. */
  readonly position?: { label: string; max: number };
  /** Items whose title holds `q`, for the target picker. */
  search(ctx: { db: Db; tenantId: string }, q: string, limit: number): Promise<TargetView[]>;
  /** The item of a key, or null when the product has no such live item. */
  describe(ctx: { db: Db; tenantId: string }, key: string): Promise<TargetView | null>;
  /** The target of a product address, such as a page of one item, or null. */
  resolve?(url: URL): TargetRef | null;
  /** The items that the user consumed to `percent` or more, for the goal condition `content_consumed`. */
  consumed?(ctx: ContentContext, percent: number): Promise<number>;
  /** The items that the user completed, for the goal condition `content_completed`. */
  completed?(ctx: ContentContext): Promise<number>;
}

/** The facts that an offer kind gets when a user takes the offer of a link. */
export interface OfferClaim {
  tx: Db;
  tenantId: string;
  partnerId: string;
  linkId: string;
  userId: string;
  /** The referral claim of the user. A user takes one offer per claim, so it keys a write that must happen once. */
  claimId: string;
  fields: Record<string, unknown>;
  target: TargetRef | null;
}

/** An offer of a link, such as a free period. The caps (lifetime, per day, per link) are framework. */
export interface OfferKind {
  readonly name: string;
  readonly label: string;
  /** The fields of the offer that a partner fills in. */
  readonly fields: z.ZodType<Record<string, unknown>>;
  /** True when the offer names the target of its link, so a link without a target cannot take it. */
  readonly needsTarget?: boolean;
  /** Gives the offer to the user, in the transaction of the claim. */
  claim(input: OfferClaim): Promise<void>;
}

/** The facts that a goal condition reads. */
export interface ConditionContext {
  db: Db;
  tenantId: string;
  partnerId: string;
  userId: string;
  targets: NamedRegistry<ContentTarget>;
}

/** A condition of a goal, such as "added an email". */
export interface GoalCondition {
  readonly name: string;
  readonly label: string;
  /** The parameters of the condition. An empty object for a condition without any. */
  readonly params: z.ZodType<Record<string, unknown>>;
  /** The condition reads payments: who met such a goal tells who paid, so the goal is a payments figure. */
  readonly payments?: boolean;
  met(ctx: ConditionContext, params: Record<string, unknown>): Promise<boolean>;
}

/** A kind of fact. `once`: one fact per user and partner, whatever the subject. */
export interface FactKind {
  readonly name: string;
  readonly label: string;
  readonly once?: boolean;
}

/** One step of a funnel: the users with a fact of one of `kinds`, `times` times or more. */
export interface FunnelStep {
  key: string;
  label: string;
  kinds: readonly string[];
  /** Default 1. The step "paid again" is `user.paid` 2 times. */
  times?: number;
}

export interface Funnel {
  readonly name: string;
  readonly label: string;
  readonly steps: readonly FunnelStep[];
}

/** A column of the Users page that the product adds, such as a usage count. */
export interface UserColumn {
  readonly name: string;
  readonly label: string;
  /** The value of each user, by user id. A user without a value is absent. */
  read(ctx: { db: Db; tenantId: string }, userIds: readonly string[]): Promise<Map<string, string | number>>;
}

/** The payment that a label reads. */
export interface PaymentRef {
  paymentId: string;
  orderId: string | null;
  mode: string | null;
  amountMinor: number;
  currency: string;
}

/** The product's name of a payment, such as the name of the thing sold. */
export interface PaymentLabel {
  readonly name: string;
  /** A label per payment id. The first registry entry that names a payment wins. */
  labels(ctx: { db: Db; tenantId: string }, payments: readonly PaymentRef[]): Promise<Map<string, string>>;
}

/** A usage count of one user in the product, such as the items opened. The goal prompt of a link can wait on one. */
export interface UsageCounter {
  readonly name: string;
  readonly label: string;
  read(ctx: { db: Db; tenantId: string }, userId: string): Promise<number>;
}

/** An empty registry of `partners`: its error codes are `partners.<what>.duplicate` and `partners.<what>.unknown`. */
export const partnersRegistry = <T extends { name: string }>(what: string): NamedRegistry<T> => new NamedRegistry<T>(what, 'partners');
