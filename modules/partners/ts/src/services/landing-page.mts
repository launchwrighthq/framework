// The page of a landing link as the app draws it: the variant of the visitor, the blocks that its
// template draws from the page document and the asset source, the doors, the offer and the capture
// of the referral. The preview reads one generation and variant of a landing through a signed token.
// The steps of the page funnel, the goal prompt steps and the offer hold come through here too.
import { asTenant, type Db } from '@launchwrighthq/db';
import { type Clock, systemClock } from '@launchwrighthq/kernel';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import { type AppliedParams, applyLinkParams, type ArrivedParams, type ShareOptions, shareLinks, type StartPayload, writeStartPayload } from '@launchwrighthq/referrals/client';
import { claims } from '@launchwrighthq/referrals/schema';
import { and, eq, isNotNull } from 'drizzle-orm';
import { type LandingDoor, type LandingEventKind, type LandingHoldRow, type LandingPlacementRow, type LandingRow, links, type LinkRow, partners } from '../schema.mts';
import { partnerError } from './errors.mts';
import type { LandingEventService } from './landing-events.mts';
import { type HoldView, holdView, type LandingHoldService } from './landing-page-offer.mts';
import { verifyPreview } from './landing-page-token.mts';
import type { LandingService } from './landings.mts';
import { type PlacementService, type ServedVariant, variantFor } from './placements.mts';
import type { OfferKind } from './registries.mts';
import { type AssetSource, type LandingBlock, pageLocale } from './templates.mts';

/** The offer of a page: the offer of the link, the delay of its sheet and the hold of the visitor. */
export interface LandingPageOffer {
  kind: string;
  label: string;
  fields: Record<string, unknown>;
  delayS: number;
  /** The hours that a hold waits for its claim. Null: no deadline. */
  hours: number | null;
  hold: HoldView | null;
}

/** What the app posts to the capture route of `referrals` when the visitor arrives. */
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

/** `GET /v1/landing/:slug`: the page JSON. */
export interface LandingPageAnswer {
  /** Null on a preview. */
  slug: string | null;
  landingId: string;
  variant: string;
  template: string;
  locale: string;
  /** A gate that the page shows first, such as `adult`, or null. */
  gate: string | null;
  subject: { kind: string; key: string; title: string };
  blocks: LandingBlock[];
  door: LandingDoor;
  opensIn: 'same' | 'new';
  /** The address of the first button, or null when config gives no address for its door. */
  cta: string | null;
  secondary: { door: LandingDoor; url: string } | null;
  /** The names of the page address that the link reads. Both buttons carry their values already. */
  forward: string[];
  offer: LandingPageOffer | null;
  capture: LandingCapture | null;
  preview: boolean;
}

/** What one request of the page brings: the visitor, the wanted locales and the addresses of the app. */
export interface PageRequest {
  tenantId: string;
  /** The visitor id of `auth`, which keeps the variant of the visitor. */
  visitor: string;
  locales: string[];
  /** What the address of the page carried, before the parameter table of the link applies. */
  arrived: ArrivedParams;
  share: ShareOptions;
  fileUrl(key: string): string;
}

export interface LandingPageDeps {
  landings: LandingService;
  placements: PlacementService;
  events: LandingEventService;
  holds: LandingHoldService;
  sources: NamedRegistry<AssetSource>;
  offers: NamedRegistry<OfferKind>;
  clock?: Clock;
}

const missing = (slug: string): never => {
  throw partnerError(404, 'partners.landing_page.unknown', 'No such landing page.', { slug });
};

/** What a door brings to the capture of the app beside the link. */
export interface DoorCargo extends Partial<Pick<AppliedParams, 'clickId' | 'params'>> {
  /** The landing and the variant that the visitor saw. */
  shown?: { landingId: string; variant: string };
  /** The signed hold of the visitor on the offer. */
  hold?: string;
}

/** The start payload of a link with the cargo of a door. */
export function startPayloadOf(link: Pick<LinkRow, 'token' | 'code'>, cargo: DoorCargo): StartPayload {
  const { clickId, params, shown, hold } = cargo;
  return { token: link.token, code: link.code, ...(clickId != null ? { clickId } : {}), ...(params != null ? { params } : {}), ...shown, ...(hold !== undefined ? { holdId: hold } : {}) };
}

/**
 * The address of a door of a link with its cargo, as the capture adapters read it: the query keys
 * `c`, `landing`, `variant` and `hold` and one key per parameter, or the groups of a start payload.
 */
export function doorUrl(door: LandingDoor, link: Pick<LinkRow, 'token' | 'code'>, cargo: DoorCargo, share: ShareOptions): string | null {
  if (door === 'telegram') return shareLinks(writeStartPayload(startPayloadOf(link, cargo)), share).telegram;
  const web = shareLinks(link.token, share).web;
  if (web === null) return null;
  const url = new URL(web);
  const { clickId, params, shown, hold } = cargo;
  const keys = { ...(clickId != null ? { c: clickId } : {}), ...params, ...(shown !== undefined ? { landing: shown.landingId, variant: shown.variant } : {}), ...(hold !== undefined ? { hold } : {}) };
  for (const [name, value] of Object.entries(keys)) url.searchParams.set(name, value);
  if (door === 'pwa') url.searchParams.set('door', 'pwa');
  return url.toString();
}

export class LandingPageService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: LandingPageDeps,
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** The live placement of a slug with its link and its served variants, or 404. A paused placement or an inactive partner has no page. */
  async placed(tenantId: string, slug: string): Promise<{ placement: LandingPlacementRow; link: LinkRow; house: boolean; served: ServedVariant[] }> {
    const placement = (await this.deps.placements.bySlug(tenantId, slug)) ?? missing(slug);
    if (placement.status !== 'live') missing(slug);
    const [row] = await this.db
      .select({ link: links, status: partners.status, house: partners.house })
      .from(links)
      .innerJoin(partners, eq(partners.id, links.partnerId))
      .where(eq(links.id, placement.linkId))
      .limit(1);
    if (row === undefined || row.status !== 'active') return missing(slug);
    const served = await this.deps.placements.served(placement.id);
    if (served.length === 0) missing(slug);
    return { placement, link: row.link, house: row.house, served };
  }

  /** The page of a slug for one visitor: the variant of the visitor's hold, else the sticky pick of the visitor. */
  async view(slug: string, req: PageRequest): Promise<LandingPageAnswer> {
    const { placement, link, house, served } = await this.placed(req.tenantId, slug);
    const hold = await this.deps.holds.of(placement.id, req.visitor);
    const kept = hold === null ? undefined : served.find((v) => v.landing.id === hold.landingId && v.variant === hold.variant);
    const picked = kept ?? variantFor(served, placement.id, req.visitor);
    if (picked === null) return missing(slug);
    const locales = placement.language === null ? req.locales : [placement.language, ...req.locales];
    const page = await this.render(picked.landing, 'live', picked.variant, locales, req, link.offer !== null && !house);
    const offer = house ? null : this.offerOf(link, placement, hold);
    const { clickId, params } = applyLinkParams(link.params, req.arrived);
    const cargo: DoorCargo = { clickId, params, shown: { landingId: picked.landing.id, variant: picked.variant }, ...(offer?.hold != null ? { hold: offer.hold.door } : {}) };
    return {
      ...page,
      slug: placement.slug,
      door: placement.door as LandingDoor,
      opensIn: placement.opensIn === 'new' ? 'new' : 'same',
      cta: doorUrl(placement.door as LandingDoor, link, cargo, req.share),
      secondary: this.secondaryOf(placement, link, req, cargo),
      forward: link.params.filter((p) => p.enabled).map((p) => p.from ?? p.name),
      offer,
      capture: { kind: 'landing', token: link.token, landingId: picked.landing.id, variant: picked.variant, language: page.locale, ...(clickId !== null ? { clickId } : {}), ...(params !== null ? { params: new URLSearchParams(params).toString() } : {}) },
    };
  }

  /** The page of one generation and variant named by a preview token signed with `key`. An expired or forged token gives 404. */
  async preview(token: string, key: string, req: Omit<PageRequest, 'visitor' | 'arrived'>): Promise<LandingPageAnswer> {
    const target = verifyPreview(key, token, this.now().getTime()) ?? missing('preview');
    const landing = await this.deps.landings.get(req.tenantId, target.landingId);
    const which = target.generation === landing.liveGeneration ? 'live' : target.generation === landing.generation ? 'draft' : missing('preview');
    const page = await this.render(landing, which, target.variant, req.locales, req, false);
    return { ...page, slug: null, door: 'web', opensIn: 'same', cta: null, secondary: null, forward: [], offer: null, capture: null, preview: true };
  }

  private secondaryOf(placement: LandingPlacementRow, link: LinkRow, req: PageRequest, cargo: DoorCargo): LandingPageAnswer['secondary'] {
    if (placement.secondaryDoor === null) return null;
    const door = placement.secondaryDoor as LandingDoor;
    const url = doorUrl(door, link, cargo, req.share);
    return url === null ? null : { door, url };
  }

  private offerOf(link: LinkRow, placement: LandingPlacementRow, hold: LandingHoldRow | null): LandingPageOffer | null {
    const kind = link.offer === null ? undefined : this.deps.offers.find(link.offer.kind);
    if (link.offer === null || kind === undefined) return null;
    return { kind: kind.name, label: kind.label, fields: link.offer.fields, delayS: placement.offerDelayS, hours: placement.offerHours, hold: hold === null ? null : holdView(hold) };
  }

  /** The parts of a page that the landing gives: the blocks of the variant in the resolved locale. */
  private async render(landing: LandingRow, which: 'live' | 'draft', variant: string, locales: string[], req: Pick<PageRequest, 'tenantId' | 'fileUrl'>, offer: boolean) {
    const template = this.deps.landings.templateOf(landing);
    const parsed = template.page.safeParse(which === 'live' ? landing.livePage : landing.page);
    if (!parsed.success || !template.variants(parsed.data).some((v) => v.id === variant)) return missing(landing.id);
    const locale = pageLocale(template.locales(parsed.data, variant), locales);
    const source = this.deps.sources.find(landing.subject.kind);
    const assets = source === undefined ? null : await asTenant(req.tenantId, () => source.assets({ db: this.db, tenantId: req.tenantId, locale }, landing.subject.key));
    if (assets === null) return missing(landing.id);
    const blocks = template.render({ page: parsed.data, variant, locale, assets, offer, fileUrl: (k) => req.fileUrl(k) });
    return {
      landingId: landing.id,
      variant,
      template: template.name,
      locale,
      gate: template.gate ?? null,
      subject: { kind: landing.subject.kind, key: landing.subject.key, title: assets.title },
      blocks,
      preview: false,
    };
  }

  /** Writes a step of the visitor on a slug. A landing or a variant that the placement does not serve gives 400. */
  async step(slug: string, s: { tenantId: string; visitor: string; kind: LandingEventKind; landingId: string; variant: string; click: string | null; language: string | null }): Promise<boolean> {
    const { placement, served } = await this.placed(s.tenantId, slug);
    if (!served.some((v) => v.landing.id === s.landingId && v.variant === s.variant)) throw partnerError(400, 'partners.landing_page.variant', 'The page does not show this variant.', { slug });
    return this.deps.events.record({ tenantId: s.tenantId, placementId: placement.id, landingId: s.landingId, variant: s.variant, linkId: placement.linkId, visitor: s.visitor, kind: s.kind, clickId: s.click, language: s.language });
  }

  /** Writes a goal prompt step of a user whose claim came through a landing. Gives false for a user from no landing. */
  async goalPromptStep(tenantId: string, userId: string, kind: 'goal_prompt_shown' | 'goal_prompt_opened'): Promise<boolean> {
    const [claim] = await this.db
      .select({ linkId: claims.partnerLinkId, landingId: claims.landingId, variant: claims.variant, clickId: claims.clickId, language: claims.language })
      .from(claims)
      .where(and(eq(claims.tenantId, tenantId), eq(claims.inviteeId, userId), isNotNull(claims.partnerLinkId), isNotNull(claims.landingId)))
      .limit(1);
    if (claim?.linkId == null || claim.landingId === null) return false;
    const found = await this.deps.placements.ofLink(claim.linkId);
    if (found === null) return false;
    const variant = claim.variant ?? found.variants.find((v) => v.landingId === claim.landingId)?.variant ?? 'a';
    return this.deps.events.record({ tenantId, placementId: found.placement.id, landingId: claim.landingId, variant, linkId: claim.linkId, visitor: `u:${userId}`, kind, clickId: claim.clickId, language: claim.language });
  }

  /** Holds the offer of a slug for the visitor, on the variant that the visitor sees. A link without an offer gives 404. */
  async holdOffer(slug: string, tenantId: string, visitor: string): Promise<LandingPageOffer> {
    const { placement, link, house, served } = await this.placed(tenantId, slug);
    const existing = await this.deps.holds.of(placement.id, visitor);
    const picked = existing === null ? variantFor(served, placement.id, visitor) : { landing: { id: existing.landingId }, variant: existing.variant };
    if (link.offer === null || house || picked === null) throw partnerError(404, 'partners.landing_offer.none', 'This page gives no offer.', { slug });
    const hold = existing ?? (await this.deps.holds.hold({ placement, landingId: picked.landing.id, variant: picked.variant, visitor, offer: link.offer }));
    return this.offerOf(link, placement, hold) ?? missing(slug);
  }
}
