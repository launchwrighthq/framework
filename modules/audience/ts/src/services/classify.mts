// The source rules: `classifySource` walks them in order and the first match wins. Pure, so the
// write at sign-up, the backfill and a repair tool give the same answer for the same facts.
import {
  hostOf,
  inAppOf,
  isOwnHost,
  type KnownSite,
  PAID_CLICK_IDS,
  registrableDomain,
  SEARCH_ENGINES,
  SOCIAL_NETWORKS,
  siteForAlias,
  siteForHost,
  sourceChannel,
} from './hosts.mts';

/** The raw facts of one arrival. Every field may be null. */
export interface SourceInput {
  /** The held referral of the visitor. A string `inviterId` names an inviting user. */
  referral: Record<string, unknown> | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  clickIdName: string | null;
  referrer: string | null;
  userAgent: string | null;
  landing: string | null;
  /** The Telegram start parameter of the first open. */
  startParam: string | null;
  surface: string | null;
}

/** What a product rule gives: true takes the rule's own channel, a string names the channel. */
export type ProductMatch = boolean | string | null | undefined;

/** A product rule of `audience.sources`. It runs before the framework rules, in its order. */
export interface SourceRule {
  /** The rule name stored in `audience.acquisitions.rule`. */
  name: string;
  source: string;
  /** The channel when `match` gives true. Default: the source. */
  channel?: string | undefined;
  match(input: SourceInput): ProductMatch;
}

export interface Classified {
  source: string;
  channel: string;
  rule: string;
}

export interface ClassifyOptions {
  rules?: readonly SourceRule[];
  searchEngines?: readonly KnownSite[];
  socialNetworks?: readonly KnownSite[];
  /** The hosts of the project. A referrer under one of them counts as no referrer. */
  ownHosts?: readonly string[];
  /** True when the `telegram` module is on: a start parameter then counts as a Telegram link. */
  telegram?: boolean;
}

const PAID_MEDIUMS = new Set(['cpc', 'ppc', 'paid', 'display', 'ads']);
const EMAIL_MEDIUMS = new Set(['email', 'newsletter']);

/** An empty input, for a user with no visitor row. */
export const NO_FACTS: SourceInput = {
  referral: null,
  utmSource: null,
  utmMedium: null,
  utmCampaign: null,
  clickIdName: null,
  referrer: null,
  userAgent: null,
  landing: null,
  startParam: null,
  surface: null,
};

function productRule(input: SourceInput, rules: readonly SourceRule[]): Classified | null {
  for (const rule of rules) {
    const hit = rule.match(input);
    if (hit === true) return { source: rule.source, channel: rule.channel ?? rule.source, rule: rule.name };
    if (typeof hit === 'string' && hit !== '') return { source: rule.source, channel: hit, rule: rule.name };
  }
  return null;
}

/** The channel that a `utm_source` names: a known network or engine, else the cleaned value. */
function utmChannel(source: string, sites: readonly KnownSite[]): string {
  return siteForAlias(sites, source)?.channel ?? sourceChannel(source);
}

function utmRule(input: SourceInput, social: readonly KnownSite[], engines: readonly KnownSite[]): Classified | null {
  const source = input.utmSource?.trim() ?? '';
  const medium = input.utmMedium?.trim().toLowerCase() ?? '';
  const channel = source === '' ? '' : utmChannel(source, [...social, ...engines]);
  if (PAID_MEDIUMS.has(medium)) return { source: 'paid', channel: channel || 'paid', rule: 'utm-paid' };
  if (EMAIL_MEDIUMS.has(medium)) return { source: 'email', channel: channel || 'email', rule: 'utm-email' };
  const network = source === '' ? null : siteForAlias(social, source);
  if (medium === 'social' || network !== null) return { source: 'social', channel: network?.channel ?? (channel || 'social'), rule: 'utm-social' };
  return null;
}

function referrerRule(host: string | null, engines: readonly KnownSite[], social: readonly KnownSite[]): Classified | null {
  if (host === null) return null;
  const engine = siteForHost(engines, host);
  if (engine !== null) return { source: 'search', channel: engine.channel, rule: 'search-referrer' };
  const network = siteForHost(social, host);
  if (network !== null) return { source: 'social', channel: network.channel, rule: 'social-referrer' };
  return null;
}

/**
 * The source, channel and rule of one arrival. The order: product rules, an inviting user, a paid
 * UTM medium, an email UTM medium, a social UTM, a paid click id, `fbclid`, a search engine
 * referrer, a social referrer, an in-app browser, any other referrer, a Telegram start parameter,
 * then `direct`.
 */
export function classifySource(input: SourceInput, opts: ClassifyOptions = {}): Classified {
  const engines = opts.searchEngines ?? SEARCH_ENGINES;
  const social = opts.socialNetworks ?? SOCIAL_NETWORKS;
  const product = productRule(input, opts.rules ?? []);
  if (product !== null) return product;
  if (typeof input.referral?.inviterId === 'string' && input.referral.inviterId !== '') return { source: 'invite', channel: 'invite', rule: 'invite' };
  const utm = utmRule(input, social, engines);
  if (utm !== null) return utm;
  const clickNetwork = input.clickIdName === null ? undefined : PAID_CLICK_IDS[input.clickIdName];
  if (clickNetwork !== undefined) return { source: 'paid', channel: clickNetwork, rule: 'click-id' };
  if (input.clickIdName === 'fbclid') return { source: 'social', channel: 'facebook', rule: 'fbclid' };
  const raw = hostOf(input.referrer);
  const host = raw !== null && isOwnHost(raw, opts.ownHosts ?? []) ? null : raw;
  const known = referrerRule(host, engines, social);
  if (known !== null) return known;
  const inApp = inAppOf(input.userAgent);
  if (inApp !== null) return { source: 'social', channel: inApp, rule: 'in-app' };
  if (host !== null) return { source: 'websites', channel: registrableDomain(host), rule: 'referrer' };
  if (opts.telegram === true && input.startParam !== null && input.startParam !== '') return { source: 'telegram-link', channel: 'telegram', rule: 'telegram-start' };
  return { source: 'direct', channel: 'direct', rule: 'direct' };
}
