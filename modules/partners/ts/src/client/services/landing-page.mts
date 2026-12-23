// The answers of the landing page routes and their parsers. The app draws its own page from the
// blocks; the parser checks the shape that every template shares and keeps the fields of each
// block as the template wrote them.
import { readStartPayload, writeStartPayload } from '@launchwrighthq/referrals/client';

export type LandingDoor = 'web' | 'pwa' | 'telegram';

/** One block of the page: its kind (`hero`, `offer`, `proof`, `faq`, `closing` for `generic`) and its fields. */
export interface LandingBlock {
  kind: string;
  [field: string]: unknown;
}

/** The hold of the offer of the visitor. */
export interface LandingHold {
  id: string;
  endsAt: string | null;
  claimed: boolean;
  /** The signed hold that a door carries to a sign-up in Telegram or on another host. */
  door: string;
}

export interface LandingOffer {
  kind: string;
  label: string;
  fields: Record<string, unknown>;
  /** The seconds before the offer sheet rises. */
  delayS: number;
  hours: number | null;
  hold: LandingHold | null;
}

/** The arrival that the app posts to `POST /v1/referrals/capture`. */
export interface LandingCapture {
  kind: 'landing';
  token: string;
  landingId: string;
  variant: string;
  language: string;
  clickId?: string;
  /** The parameters that the link keeps, as the text of a query. */
  params?: string;
}

/** `GET /v1/landing/:slug` and `GET /v1/landing/preview`. */
export interface LandingPageAnswer {
  slug: string | null;
  landingId: string;
  variant: string;
  template: string;
  locale: string;
  gate: string | null;
  subject: { kind: string; key: string; title: string };
  blocks: LandingBlock[];
  door: LandingDoor;
  opensIn: 'same' | 'new';
  cta: string | null;
  secondary: { door: LandingDoor; url: string } | null;
  forward: string[];
  offer: LandingOffer | null;
  capture: LandingCapture | null;
  preview: boolean;
}

/** The steps that the page sends to `POST /v1/landing/:slug/event`. */
export type LandingStepKind = 'view' | 'cta' | 'tg' | 'install' | 'play' | 'gate_pass' | 'offer_shown';

export interface LandingStepAnswer {
  recorded: boolean;
}

/** A refused answer field: the parsers throw it, and the client wraps it with status 0. */
export class LandingAnswerError extends Error {
  constructor(readonly field: string, want: string) {
    super(`Answer field "${field}" is not ${want}`);
    this.name = 'LandingAnswerError';
  }
}

type Obj = Record<string, unknown>;
const DOORS: readonly LandingDoor[] = ['web', 'pwa', 'telegram'];

const bad = (field: string, want: string): never => {
  throw new LandingAnswerError(field, want);
};
const object = (v: unknown, field: string): Obj => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : bad(field, 'an object'));
const text = (o: Obj, k: string): string => (typeof o[k] === 'string' ? (o[k] as string) : bad(k, 'a string'));
const textOrNull = (o: Obj, k: string): string | null => (o[k] === null ? null : text(o, k));
const num = (o: Obj, k: string): number => (typeof o[k] === 'number' && Number.isFinite(o[k]) ? (o[k] as number) : bad(k, 'a number'));
const numOrNull = (o: Obj, k: string): number | null => (o[k] === null ? null : num(o, k));
const bool = (o: Obj, k: string): boolean => (typeof o[k] === 'boolean' ? (o[k] as boolean) : bad(k, 'a boolean'));
const list = (o: Obj, k: string): unknown[] => (Array.isArray(o[k]) ? (o[k] as unknown[]) : bad(k, 'a list'));
const door = (o: Obj, k: string): LandingDoor => DOORS.find((d) => d === o[k]) ?? bad(k, 'web, pwa or telegram');

export function parseHold(v: unknown): LandingHold {
  const o = object(v, 'hold');
  return { id: text(o, 'id'), endsAt: textOrNull(o, 'endsAt'), claimed: bool(o, 'claimed'), door: text(o, 'door') };
}

function offerOf(v: unknown): LandingOffer {
  const o = object(v, 'offer');
  return { kind: text(o, 'kind'), label: text(o, 'label'), fields: object(o.fields, 'offer.fields'), delayS: num(o, 'delayS'), hours: numOrNull(o, 'hours'), hold: o.hold === null ? null : parseHold(o.hold) };
}

function captureOf(v: unknown): LandingCapture {
  const o = object(v, 'capture');
  if (o.kind !== 'landing') bad('capture.kind', 'landing');
  const out: LandingCapture = { kind: 'landing', token: text(o, 'token'), landingId: text(o, 'landingId'), variant: text(o, 'variant'), language: text(o, 'language') };
  if (o.clickId !== undefined) out.clickId = text(o, 'clickId');
  if (o.params !== undefined) out.params = text(o, 'params');
  return out;
}

function blockOf(v: unknown): LandingBlock {
  const o = object(v, 'blocks');
  return { ...o, kind: text(o, 'kind') };
}

export function parseLandingPage(v: unknown): LandingPageAnswer {
  const o = object(v, '(root)');
  const subject = object(o.subject, 'subject');
  const secondary = o.secondary === null ? null : object(o.secondary, 'secondary');
  return {
    slug: textOrNull(o, 'slug'),
    landingId: text(o, 'landingId'),
    variant: text(o, 'variant'),
    template: text(o, 'template'),
    locale: text(o, 'locale'),
    gate: textOrNull(o, 'gate'),
    subject: { kind: text(subject, 'kind'), key: text(subject, 'key'), title: text(subject, 'title') },
    blocks: list(o, 'blocks').map(blockOf),
    door: door(o, 'door'),
    opensIn: o.opensIn === 'new' ? 'new' : o.opensIn === 'same' ? 'same' : bad('opensIn', 'same or new'),
    cta: textOrNull(o, 'cta'),
    secondary: secondary === null ? null : { door: door(secondary, 'door'), url: text(secondary, 'url') },
    forward: list(o, 'forward').map((n) => (typeof n === 'string' ? n : bad('forward', 'a list of strings'))),
    offer: o.offer === null ? null : offerOf(o.offer),
    capture: o.capture === null ? null : captureOf(o.capture),
    preview: bool(o, 'preview'),
  };
}

export function parseLandingStep(v: unknown): LandingStepAnswer {
  return { recorded: bool(object(v, '(root)'), 'recorded') };
}

export function parseLandingOffer(v: unknown): { offer: LandingOffer } {
  return { offer: offerOf(object(v, '(root)').offer) };
}

export function parseClaimedHold(v: unknown): { hold: LandingHold } {
  return { hold: parseHold(object(v, '(root)').hold) };
}

const ANY_TOKEN = /^[A-Za-z0-9_-]+$/;

/**
 * The address of a door with the hold that the visitor took after the page loaded, so the sign-up
 * behind the door gets the offer. The address of a page that loads with a hold has it already.
 */
export function doorWithHold(address: string, hold: LandingHold): string {
  const url = new URL(address);
  const start = url.searchParams.get('startapp');
  if (start === null) url.searchParams.set('hold', hold.door);
  else {
    const payload = readStartPayload(start, ANY_TOKEN);
    if (payload !== null) url.searchParams.set('startapp', writeStartPayload({ ...payload, holdId: hold.door }));
  }
  return url.toString();
}
