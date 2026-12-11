import { ACCOUNT_FOLD_HOOKS, DB, type Db, type FoldHookRegistry } from '@launchwrighthq/db';
import { DYNAMIC_CONFIG } from '@launchwrighthq/config';
import { type App, BootError, CLOCK, CONFIG, optionalPeer, provider, type QueuePeer } from '@launchwrighthq/kernel';
import { PERMISSIONS } from '@launchwrighthq/rbac';
import { type AbtestsConfig, abtestsConfig } from './config.mts';
import { abtestsPermissions } from './permissions.mts';
import { AbtestService } from './services/abtests.mts';
import { AbtestCatalog } from './services/catalog.mts';
import { abtestsFoldHook } from './services/fold.mts';
import { importQueue } from './services/peer-imports.mjs';
import { modalsPeer, type PeerProofCheck } from './services/peers.mts';
import { ProofSigner } from './services/proof.mts';
import { ABTEST_CATALOG, ABTESTS } from './tokens.mts';

const QUEUE_PEER = '@launchwrighthq/queue';

/** The schedule of job `abtests.prune` per app, removed at the shutdown of that app. */
const unschedulePrune = new WeakMap<App, () => void>();

/**
 * Binds `ABTESTS` and an empty `ABTEST_CATALOG` when no provider bound one before, and registers
 * the leaves `abtests.read` and `abtests.write`. Boot checks that `CONFIG_REGISTRY` holds the
 * split key of every test (`abtests.config`), registers the fold hook in `ACCOUNT_FOLD_HOOKS`, and
 * with `queue` schedules job `abtests.prune` on `abtests.pruneCron`.
 */
export const abtestsProvider = provider({
  name: 'abtests',
  requires: ['kernel', 'db', 'rbac', 'config', 'auth'],
  config: { section: 'abtests', schema: abtestsConfig },
  register(app) {
    app.get(PERMISSIONS).register(abtestsPermissions);
    if (!app.has(ABTEST_CATALOG)) app.instance(ABTEST_CATALOG, new AbtestCatalog([]));
    app.singleton(ABTESTS, (c) => {
      const cfg = c.get(CONFIG).section<AbtestsConfig>('abtests');
      return new AbtestService({
        db: c.get(DB),
        catalog: c.get(ABTEST_CATALOG),
        config: c.get(DYNAMIC_CONFIG),
        signer: new ProofSigner(cfg.secret, cfg.proofTtlMs),
        surfaces: cfg.surfaces,
        clock: c.get(CLOCK),
      });
    });
  },
  async boot(app) {
    const registry = app.get(DYNAMIC_CONFIG).registry;
    const missing = app
      .get(ABTEST_CATALOG)
      .list()
      .filter((def) => !registry.has(def.key))
      .map((def) => def.key);
    if (missing.length > 0) {
      throw new BootError(
        'abtests.config',
        `Boot failed in module "abtests": CONFIG_REGISTRY has no key ${missing.join(', ')}. Merge the registry of the catalog: mergeConfigRegistries(own, catalog.registry).`,
        { context: { module: 'abtests', key: missing[0], missing } },
      );
    }
    app.get(ABTESTS);
    if (app.has(ACCOUNT_FOLD_HOOKS)) (app.get(ACCOUNT_FOLD_HOOKS) as FoldHookRegistry<Db>).register(abtestsFoldHook);
    await schedulePrune(app);
    await bindModalsProofCheck(app);
  },
  shutdown(app) {
    unschedulePrune.get(app)?.();
    unschedulePrune.delete(app);
  },
});

async function schedulePrune(app: App): Promise<void> {
  const { pruneCron } = app.get(CONFIG).section<AbtestsConfig>('abtests');
  if (pruneCron === null) return;
  const queue = await optionalPeer<QueuePeer>(QUEUE_PEER, importQueue);
  if (queue === undefined || !app.has(queue.QUEUE)) return;
  const { pruneJob } = await import('./jobs/prune.job.mts');
  unschedulePrune.set(app, queue.schedule('abtests.prune', pruneCron, pruneJob));
}

/**
 * When the `modals` package is installed, binds its token `MODALS_PROOF_CHECK` to the proof check
 * of `abtests`: `abtest` is the test and `variant` the group. The proof holds no tenant, so the
 * check reads no `tenantId`. `modals` is an optional peer, so a missing package is not an error.
 */
async function bindModalsProofCheck(app: App): Promise<void> {
  const modals = await modalsPeer();
  if (modals === undefined) return;
  const abtests = app.get(ABTESTS);
  const check: PeerProofCheck = (q) => abtests.proven(q.abtest, q.subjectId, q.variant, q.proof);
  app.instance(modals.MODALS_PROOF_CHECK, check);
}
