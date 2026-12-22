// The answer checks of the client. Each one reads an unknown JSON value into its wire type, or
// throws `ReferralsClientError` with code `referrals.client.answer` that names the bad field, so a
// server of another version fails at the call and not later in a screen.
import type {
  CaptureAnswer,
  CaptureResult,
  ClaimRewardsAnswer,
  InviteAnswer,
  InviteCountersAnswer,
  InviteOffer,
  KindAmounts,
  PersonAnswer,
  ReferralPerson,
  ReferralsPage,
  ReferralTree,
  RewardLine,
  RewardsAnswer,
  RewardTotal,
  ShareLinks,
  TreeLevel,
} from './types.mts';

/** A refusal of the server (`status` and its error code) or an answer of the wrong shape (`status` 0). */
export class ReferralsClientError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    opts?: { cause?: unknown },
  ) {
    super(message, opts);
    this.name = 'ReferralsClientError';
  }
}

type Obj = Record<string, unknown>;

function fail(path: string, want: string): never {
  throw new ReferralsClientError(0, 'referrals.client.answer', `Answer field "${path}" is not ${want}`);
}

function obj(v: unknown, path: string): Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : fail(path, 'an object');
}
function str(v: unknown, path: string): string {
  return typeof v === 'string' ? v : fail(path, 'a string');
}
function num(v: unknown, path: string): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fail(path, 'a number');
}
function bool(v: unknown, path: string): boolean {
  return typeof v === 'boolean' ? v : fail(path, 'a boolean');
}
function strOrNull(v: unknown, path: string): string | null {
  return v === null ? null : str(v, path);
}
function list<T>(v: unknown, path: string, item: (x: unknown, p: string) => T): T[] {
  return Array.isArray(v) ? v.map((x, i) => item(x, `${path}.${i}`)) : fail(path, 'a list');
}
function oneOf<T extends string>(v: unknown, path: string, values: readonly T[]): T {
  return values.includes(v as T) ? (v as T) : fail(path, `one of ${values.join(', ')}`);
}

const CAPTURES: readonly CaptureResult[] = ['captured', 'none', 'unknown_link', 'taken'];

function shareLinks(v: unknown, p: string): ShareLinks {
  const o = obj(v, p);
  return { web: strOrNull(o.web, `${p}.web`), telegram: strOrNull(o.telegram, `${p}.telegram`), bot: strOrNull(o.bot, `${p}.bot`) };
}

function amounts(v: unknown, p: string): KindAmounts {
  return Object.fromEntries(Object.entries(obj(v, p)).map(([k, x]) => [k, num(x, `${p}.${k}`)]));
}

function person(v: unknown, p: string): ReferralPerson {
  const o = obj(v, p);
  return {
    id: str(o.id, `${p}.id`),
    depth: num(o.depth, `${p}.depth`),
    pending: bool(o.pending, `${p}.pending`),
    name: strOrNull(o.name, `${p}.name`),
    joinedAt: str(o.joinedAt, `${p}.joinedAt`),
    earned: amounts(o.earned, `${p}.earned`),
  };
}

function line(v: unknown, p: string): RewardLine {
  const o = obj(v, p);
  return {
    id: str(o.id, `${p}.id`),
    kind: str(o.kind, `${p}.kind`),
    amount: num(o.amount, `${p}.amount`),
    valueMinor: num(o.valueMinor, `${p}.valueMinor`),
    currency: strOrNull(o.currency, `${p}.currency`),
    baseAmount: num(o.baseAmount, `${p}.baseAmount`),
    depth: num(o.depth, `${p}.depth`),
    sourceKind: str(o.sourceKind, `${p}.sourceKind`),
    personId: strOrNull(o.personId, `${p}.personId`),
    createdAt: str(o.createdAt, `${p}.createdAt`),
    cancelled: bool(o.cancelled, `${p}.cancelled`),
    held: bool(o.held, `${p}.held`),
  };
}

function total(v: unknown, p: string): RewardTotal {
  const o = obj(v, p);
  return {
    kind: str(o.kind, `${p}.kind`),
    unit: str(o.unit, `${p}.unit`),
    scale: num(o.scale, `${p}.scale`),
    earned: num(o.earned, `${p}.earned`),
    claimed: num(o.claimed, `${p}.claimed`),
    cancelled: num(o.cancelled, `${p}.cancelled`),
    held: num(o.held, `${p}.held`),
    toClaim: num(o.toClaim, `${p}.toClaim`),
    display: str(o.display, `${p}.display`),
    claimable: bool(o.claimable, `${p}.claimable`),
  };
}

function level(v: unknown, p: string): TreeLevel {
  const o = obj(v, p);
  return { depth: num(o.depth, `${p}.depth`), rate: num(o.rate, `${p}.rate`), people: num(o.people, `${p}.people`), pending: num(o.pending, `${p}.pending`), earned: amounts(o.earned, `${p}.earned`) };
}

/** The offer of an invitee: a kind, a label and the fields of the kind. */
function inviteOffer(v: unknown, p: string): InviteOffer {
  const o = obj(v, p);
  return { kind: str(o.kind, `${p}.kind`), label: str(o.label, `${p}.label`), fields: obj(o.fields, `${p}.fields`) };
}

export function parseInvite(v: unknown): InviteAnswer {
  const o = obj(v, 'invite');
  return {
    token: str(o.token, 'token'),
    share: shareLinks(o.share, 'share'),
    offer: o.offer === null ? null : inviteOffer(o.offer, 'offer'),
    joined: num(o.joined, 'joined'),
    waiting: num(o.waiting, 'waiting'),
    opened: num(o.opened, 'opened'),
    shared: num(o.shared, 'shared'),
  };
}

export function parseInviteCounters(v: unknown): InviteCountersAnswer {
  const o = obj(v, 'counters');
  return { opened: num(o.opened, 'opened'), shared: num(o.shared, 'shared') };
}

export function parseReferralsPage(v: unknown): ReferralsPage {
  const o = obj(v, 'referrals');
  return { depth: num(o.depth, 'depth'), people: list(o.people, 'people', person), total: num(o.total, 'total'), cursor: strOrNull(o.cursor, 'cursor') };
}

export function parseTree(v: unknown): ReferralTree {
  return { levels: list(obj(v, 'tree').levels, 'levels', level) };
}

export function parsePerson(v: unknown): PersonAnswer {
  const o = obj(v, 'person');
  return { person: person(o.person, 'person'), history: list(o.history, 'history', line), cursor: strOrNull(o.cursor, 'cursor') };
}

export function parseRewards(v: unknown): RewardsAnswer {
  const o = obj(v, 'rewards');
  return { totals: list(o.totals, 'totals', total), history: list(o.history, 'history', line), cursor: strOrNull(o.cursor, 'cursor') };
}

export function parseClaimRewards(v: unknown): ClaimRewardsAnswer {
  const o = obj(v, 'claim');
  return { created: bool(o.created, 'created'), paid: amounts(o.paid, 'paid'), totals: list(o.totals, 'totals', total) };
}

export function parseCapture(v: unknown): CaptureAnswer {
  return { outcome: oneOf(obj(v, 'capture').outcome, 'outcome', CAPTURES) };
}
