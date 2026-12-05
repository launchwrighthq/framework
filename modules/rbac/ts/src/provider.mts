import { DB } from '@launchwrighthq/db';
import { type App, CONFIG, EVENTS, optionalPeer, provider, type Token } from '@launchwrighthq/kernel';
import { type RbacConfig, rbacConfig } from './config.mts';
import { rbacPermissions } from './permissions.mts';
import { type RbacAuditSink, RbacStore } from './services/rbac.mts';
import { createPermissionRegistry, definePermissions } from './services/registry.mts';
import { PERMISSIONS, RBAC } from './tokens.mts';

/**
 * The `AUDIT` token of `@launchwrighthq/audit`, or undefined when that package is not installed.
 * `audit` is an optional peer, so a missing package is not an error.
 */
async function auditToken(): Promise<Token<RbacAuditSink> | undefined> {
  return (await optionalPeer('@launchwrighthq/audit', () => import('@launchwrighthq/audit')))?.AUDIT;
}

/** The `AUDIT` token per app, found at boot. */
const auditTokens = new WeakMap<App, Token<RbacAuditSink>>();

/** The audit log of the app, or undefined when `audit` is not installed. */
function auditOf(app: App): RbacAuditSink | undefined {
  const t = auditTokens.get(app);
  return t !== undefined && app.has(t) ? app.get(t) : undefined;
}

/**
 * Binds `PERMISSIONS` (the registry, with the `roles.*` leaves and config `rbac.permissions`) and
 * `RBAC` (the service on `DB`). Requires `db`, so a project without it fails at createApp.
 * A module that requires `rbac` registers its leaves in its own `register()`; providers register
 * in `requires` order, so the registry is complete before the first `boot()`.
 * When `audit` is installed, `deleteRole` writes its audit row through `AUDIT`.
 */
export const rbacProvider = provider({
  name: 'rbac',
  requires: ['kernel', 'db'],
  config: { section: 'rbac', schema: rbacConfig },
  register(app) {
    const cfg = app.get(CONFIG).section<RbacConfig>('rbac');
    app.singleton(PERMISSIONS, () => {
      const registry = createPermissionRegistry([rbacPermissions]);
      for (const leaf of cfg.permissions) {
        const dot = leaf.lastIndexOf('.');
        registry.register(definePermissions(leaf.slice(0, dot), [leaf.slice(dot + 1)]));
      }
      return registry;
    });
    app.singleton(RBAC, (c) => new RbacStore(c.get(DB), c.get(PERMISSIONS), { audit: () => auditOf(app), events: c.get(EVENTS) }));
  },
  async boot(app) {
    const t = await auditToken();
    if (t !== undefined) auditTokens.set(app, t);
  },
});
