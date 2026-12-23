import { ACCOUNT_FOLD_HOOKS, type Db } from '@launchwrighthq/db';
import { DB } from '@launchwrighthq/db';
import { type App, CLOCK, CONFIG, EVENTS, LOGGER, optionalPeer, provider, type Token } from '@launchwrighthq/kernel';
import { NOTIFY } from '@launchwrighthq/notify';
import { QUEUE, schedule } from '@launchwrighthq/queue';
import { PERMISSIONS } from '@launchwrighthq/rbac';
import { type BroadcastsConfig, broadcastsConfig } from './config.mts';
import { expandJob } from './jobs/expand.job.mts';
import { resumeJob } from './jobs/resume.job.mts';
import { startJob } from './jobs/start.job.mts';
import { broadcastsPermissions, broadcastTemplatePermissions } from './permissions.mts';
import { AudienceRegistry } from './services/audience.mts';
import { CampaignService } from './services/campaigns.mts';
import { broadcastsFoldHook } from './services/fold-hook.mts';
import { abtestGroups, type AbtestsService } from './services/groups.mts';
import { MarkupRegistry } from './services/markup.mts';
import { messageNotification } from './services/message.mts';
import { PageStepRegistry } from './services/page-steps.mts';
import { llmPeer } from './services/peers.mts';
import { Templates } from './services/templates.mts';
import { llmTranslator } from './services/translate.mts';
import { BROADCAST_CRITERIA, BROADCAST_GROUPS, BROADCAST_MARKUP, BROADCAST_PAGE_STEPS, BROADCAST_TEMPLATES, BROADCAST_TRANSLATOR, BROADCASTS } from './tokens.mts';

/** The schedule names of jobs `broadcasts.start` and `broadcasts.resume`. */
const START_SCHEDULE = 'broadcasts.start';
const RESUME_SCHEDULE = 'broadcasts.resume';

/** The schedule releases of each app, called at the shutdown of that app. */
const releases = new WeakMap<App, Array<() => void>>();

/** The `abtests` package. It is an optional peer that this package lists only for its tests, so its name is a value. */
const ABTESTS_PACKAGE = '@launchwrighthq/abtests';

const cfgOf = (app: App): BroadcastsConfig => app.get(CONFIG).section<BroadcastsConfig>('broadcasts');

/**
 * Registers the leaves of `broadcasts`, the notify type `broadcasts.message` for config
 * `broadcasts.channels`, and binds `BROADCASTS`, `BROADCAST_CRITERIA` and `BROADCAST_TEMPLATES`.
 * Boot adds the fold hook to `ACCOUNT_FOLD_HOOKS`, binds `BROADCAST_GROUPS` over `abtests` and
 * `BROADCAST_TRANSLATOR` over `llm` when they are in the app, and schedules jobs
 * `broadcasts.start` and `broadcasts.resume`.
 */
export const broadcastsProvider = provider({
  name: 'broadcasts',
  requires: ['kernel', 'db', 'queue', 'rbac', 'auth', 'notify'],
  config: { section: 'broadcasts', schema: broadcastsConfig },
  register(app) {
    const cfg = cfgOf(app);
    app.get(PERMISSIONS).register(broadcastsPermissions);
    app.get(PERMISSIONS).register(broadcastTemplatePermissions);
    app.get(NOTIFY).register(messageNotification(cfg.channels, cfg.conversion));
    app.singleton(BROADCAST_CRITERIA, () => new AudienceRegistry());
    app.singleton(BROADCAST_MARKUP, () => new MarkupRegistry());
    app.singleton(BROADCAST_PAGE_STEPS, () => new PageStepRegistry());
    app.singleton(BROADCAST_TEMPLATES, (c) => new Templates(() => c.get(DB)));
    app.singleton(
      BROADCASTS,
      (c) =>
        new CampaignService({
          db: () => c.get(DB),
          notify: () => c.get(NOTIFY),
          criteria: c.get(BROADCAST_CRITERIA),
          markup: c.get(BROADCAST_MARKUP),
          steps: c.get(BROADCAST_PAGE_STEPS),
          settings: cfg,
          groups: () => (c.has(BROADCAST_GROUPS) ? c.get(BROADCAST_GROUPS) : undefined),
          dispatchPage: async (tx: Db, campaignId, cursor, tenantId, runAt) => {
            const queue = c.get(QUEUE);
            const dedupe = queue.driver().supports('dedupe');
            await queue.dispatch(
              expandJob,
              { campaignId, cursor },
              { tx, tenantId, ...(runAt !== undefined ? { runAt } : {}), ...(dedupe ? { dedupeKey: `broadcasts.expand:${campaignId}:${cursor ?? ''}` } : {}) },
            );
          },
          clock: c.get(CLOCK),
          events: c.get(EVENTS),
          ...(c.has(LOGGER) ? { log: c.get(LOGGER) } : {}),
        }),
    );
  },
  async boot(app) {
    const cfg = cfgOf(app);
    if (app.has(ACCOUNT_FOLD_HOOKS)) app.get(ACCOUNT_FOLD_HOOKS).register(broadcastsFoldHook);
    await bindGroups(app);
    await bindTranslator(app);
    releases.set(app, [schedule(START_SCHEDULE, cfg.cron, startJob), schedule(RESUME_SCHEDULE, cfg.cron, resumeJob)]);
  },
  shutdown(app) {
    for (const release of releases.get(app) ?? []) release();
    releases.delete(app);
  },
});

/** With `abtests` and its `ABTESTS`, binds `BROADCAST_GROUPS` over it, unless the app bound its own. */
async function bindGroups(app: App): Promise<void> {
  if (app.has(BROADCAST_GROUPS)) return;
  const mod = await optionalPeer(ABTESTS_PACKAGE, async () => (await import(ABTESTS_PACKAGE)) as unknown);
  const token = (mod as { ABTESTS?: Token<AbtestsService> } | undefined)?.ABTESTS;
  if (token === undefined || !app.has(token)) return;
  app.instance(BROADCAST_GROUPS, abtestGroups(app.get(token)));
}

/** With `llm` and its `LLM`, binds `BROADCAST_TRANSLATOR` over it, unless the app bound its own. */
async function bindTranslator(app: App): Promise<void> {
  if (app.has(BROADCAST_TRANSLATOR)) return;
  const llm = await llmPeer();
  if (llm === undefined || !app.has(llm.LLM)) return;
  app.instance(BROADCAST_TRANSLATOR, llmTranslator(app.get(llm.LLM)));
}
