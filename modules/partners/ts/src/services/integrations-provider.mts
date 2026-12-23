// The integrations part of `partnersProvider`. `registerIntegrations` binds the services of
// integrations, postbacks, deliveries and tags, the pixel drivers and the delivery queue, and adds
// the delivery fact hook and the goal guard. `bootIntegrations` binds the ports of the optional
// peers `webhooks` (the outbound check and the signed attempt) and `secrets` (the sealed box), adds
// the reconcile task to `INTERVALS` and registers the cron schedule of the clean-up.
import { AUDIT } from '@launchwrighthq/audit';
import { DB } from '@launchwrighthq/db';
import { type SafeFetch, safeFetch } from '@launchwrighthq/http';
import { type App, CLOCK, type Container, LaunchwrightError, optionalPeer, type Token } from '@launchwrighthq/kernel';
import { INTERVALS, QUEUE, schedule } from '@launchwrighthq/queue';
import { Ga4MeasurementPixel } from '../drivers/pixel/ga4-measurement.mts';
import { GoogleDataManagerPixel, type ServiceAccountKey, serviceAccountTokens } from '../drivers/pixel/google-data-manager.mts';
import { MetaCapiPixel } from '../drivers/pixel/meta-capi.mts';
import { TiktokEventsPixel } from '../drivers/pixel/tiktok-events.mts';
import { jobQueue } from '../jobs/deliveries.job.mts';
import { RECONCILE_EVERY_MS, RECONCILE_TASK, runReconcile } from '../jobs/reconcile.job.mts';
import { RETENTION_CRON, RETENTION_TASK, retentionJob } from '../jobs/retention.job.mts';
import { BrowserIdService } from './browser-ids.mts';
import { DeliveryService } from './deliveries.mts';
import { partnerError } from './errors.mts';
import { withheldGoals } from './goals.mts';
import { IntegrationService } from './integrations.mts';
import {
  CREDENTIAL_BOX,
  type CredentialBox,
  DELIVERY_QUEUE,
  PARTNER_BROWSER_IDS,
  PARTNER_DELIVERIES,
  PARTNER_INTEGRATIONS,
  PARTNER_POSTBACKS,
  PARTNER_TAGS,
  PIXEL_DRIVERS,
  PIXEL_IDENTITY,
  POSTBACK_TRANSPORT,
  type PostbackTransport,
  type SendOutcome,
} from './integrations-tokens.mts';
import { linkPage } from './link-page.mts';
import { PARTNER_PAYMENT_FEED } from './payouts-setup.mts';
import { pixelTypes } from './pixels.mts';
import { PostbackService } from './postbacks.mts';
import { FACT_HOOKS, FACT_KINDS, GOAL_GUARDS, PARTNER_FACT_HOOKS, PARTNER_GOALS } from './registries-tokens.mts';
import { TagService } from './tags.mts';

const WEBHOOKS_PEER = '@launchwrighthq/webhooks';
const SECRETS_PEER = '@launchwrighthq/secrets';

/** The first bytes of an answer that a postback attempt keeps. */
const ANSWER_BYTES = 4096;
/** The timeout of one postback attempt. */
const POSTBACK_TIMEOUT_MS = 10_000;

/** The members of `@launchwrighthq/webhooks` that postbacks use. */
interface WebhooksPeer {
  readonly WEBHOOKS_IO: Token<{ fetch: SafeFetch; lookup: unknown; now(): number }>;
  attemptDelivery(fetch: SafeFetch, req: Record<string, unknown>, nowMs: () => number): Promise<SendOutcome>;
  checkEndpointUrl(raw: string, rules: { allowHttp: boolean; lookup: unknown }): Promise<URL>;
}

/** The member of `@launchwrighthq/secrets` that seals the credentials. */
interface SecretsPeer {
  readonly SEALED_BOX: Token<CredentialBox>;
}

export interface IntegrationsOptions {
  /** The key file of the Google service account that sends Ads conversions. Without it, the Ads half closes. */
  googleServiceAccount?: ServiceAccountKey;
}

function missing(what: string, peer: string): never {
  throw new LaunchwrightError('partners.integration.peer', `Postbacks and pixel tokens need ${what}: install and enable ${peer}.`, { context: { peer } });
}

/** The transport of postbacks on the outbound attempt of `webhooks`. */
export function webhooksTransport(peer: WebhooksPeer, app: Container): PostbackTransport {
  const io = () => app.get(peer.WEBHOOKS_IO);
  return {
    async check(url) {
      try {
        await peer.checkEndpointUrl(url, { allowHttp: false, lookup: io().lookup });
      } catch (cause) {
        throw partnerError(400, 'partners.postback.host', `The postback host is refused: it must resolve to a public address.`, { host: new URL(url).host }, cause);
      }
    },
    send: (req) =>
      peer.attemptDelivery(
        io().fetch,
        { method: req.method, url: req.url, body: req.body ?? '', secret: req.secret, event: req.event, deliveryId: req.deliveryId, timeoutMs: POSTBACK_TIMEOUT_MS, keep: { bytes: ANSWER_BYTES } },
        () => io().now(),
      ),
  };
}

function bindPorts(app: App, opts: IntegrationsOptions): void {
  if (!app.has(DELIVERY_QUEUE)) app.singleton(DELIVERY_QUEUE, (c) => jobQueue(() => c.get(QUEUE)));
  if (!app.has(PIXEL_DRIVERS)) {
    app.singleton(PIXEL_DRIVERS, (c) => {
      const deps = { fetch: safeFetch, clock: c.get(CLOCK) };
      const key = opts.googleServiceAccount;
      return {
        meta: new MetaCapiPixel(deps),
        tiktok: new TiktokEventsPixel(deps),
        googleAds: new GoogleDataManagerPixel({ ...deps, accessToken: key === undefined ? null : serviceAccountTokens(deps, key) }),
        ga4: new Ga4MeasurementPixel(deps),
      };
    });
  }
}

function bindServices(app: App): void {
  app.singleton(PARTNER_BROWSER_IDS, (c) => new BrowserIdService(c.get(DB), { clock: c.get(CLOCK) }));
  app.singleton(PARTNER_TAGS, (c) => new TagService(c.get(DB), { audit: () => c.get(AUDIT) }));
  app.singleton(
    PARTNER_INTEGRATIONS,
    (c) =>
      new IntegrationService(c.get(DB), {
        kinds: c.get(FACT_KINDS),
        pixels: () => pixelTypes(c.get(PIXEL_DRIVERS)),
        box: () => (c.has(CREDENTIAL_BOX) ? c.get(CREDENTIAL_BOX) : missing('the sealed box', SECRETS_PEER)),
        tags: c.get(PARTNER_TAGS),
        audit: () => c.get(AUDIT),
        clock: c.get(CLOCK),
      }),
  );
  const transport = (c: Container) => (): PostbackTransport => (c.has(POSTBACK_TRANSPORT) ? c.get(POSTBACK_TRANSPORT) : missing('the outbound attempt', WEBHOOKS_PEER));
  app.singleton(PARTNER_POSTBACKS, (c) => new PostbackService(c.get(DB), { integrations: c.get(PARTNER_INTEGRATIONS), transport: transport(c), audit: () => c.get(AUDIT), clock: c.get(CLOCK) }));
  app.singleton(PARTNER_DELIVERIES, (c) => {
    const integrations = c.get(PARTNER_INTEGRATIONS);
    return new DeliveryService(c.get(DB), {
      integrations,
      transport: transport(c),
      pixels: () => pixelTypes(c.get(PIXEL_DRIVERS)),
      known: (fact) => c.get(PARTNER_BROWSER_IDS).identityOf(fact),
      pageAddress: linkPage(c),
      ...(c.has(PIXEL_IDENTITY) ? { identity: c.get(PIXEL_IDENTITY) } : {}),
      withheldGoals: (db, partner) => withheldGoals(c.get(PARTNER_GOALS), db, partner),
      credentialOf: (row) => integrations.credentialOf(row),
      queue: () => c.get(DELIVERY_QUEUE),
      random: () => Math.random(),
      audit: () => c.get(AUDIT),
      clock: c.get(CLOCK),
    });
  });
}

/** Binds the services and the ports that no earlier provider bound, and adds the fact hook and the goal guard. */
export function registerIntegrations(app: App, opts: IntegrationsOptions = {}): void {
  bindPorts(app, opts);
  bindServices(app);
  app.get(FACT_HOOKS).register({ name: 'partners.deliveries', recorded: (tx, fact) => app.get(PARTNER_DELIVERIES).factHook().recorded(tx, fact) });
  app.get(GOAL_GUARDS).register({ name: 'partners.integrations', blockers: (tx, goal) => app.get(PARTNER_INTEGRATIONS).goalGuard().blockers(tx, goal) });
}

/** Binds the ports of `webhooks` and `secrets` when they are installed, and adds the reconcile task and the clean-up schedule. Gives the release of the schedule. */
export async function bootIntegrations(app: App): Promise<() => void> {
  const webhooks = await optionalPeer<WebhooksPeer>(WEBHOOKS_PEER, () => import(/* @vite-ignore */ WEBHOOKS_PEER));
  if (webhooks !== undefined && app.has(webhooks.WEBHOOKS_IO) && !app.has(POSTBACK_TRANSPORT)) app.instance(POSTBACK_TRANSPORT, webhooksTransport(webhooks, app));
  const secrets = await optionalPeer<SecretsPeer>(SECRETS_PEER, () => import(/* @vite-ignore */ SECRETS_PEER));
  if (secrets !== undefined && app.has(secrets.SEALED_BOX) && !app.has(CREDENTIAL_BOX)) app.instance(CREDENTIAL_BOX, app.get(secrets.SEALED_BOX));
  const intervals = app.get(INTERVALS);
  intervals.every(RECONCILE_TASK, RECONCILE_EVERY_MS, async () => {
    await runReconcile({
      deliveries: app.get(PARTNER_DELIVERIES),
      hooks: app.get(PARTNER_FACT_HOOKS),
      feed: app.has(PARTNER_PAYMENT_FEED) ? app.get(PARTNER_PAYMENT_FEED) : null,
      clock: app.get(CLOCK),
    });
  });
  return schedule(RETENTION_TASK, RETENTION_CRON, retentionJob);
}
