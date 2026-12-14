import { AUDIT } from '@launchwrighthq/audit';
import { DB } from '@launchwrighthq/db';
import { BootError, CLOCK, CONFIG, EVENTS, LOGGER, provider } from '@launchwrighthq/kernel';
import { PERMISSIONS, RBAC } from '@launchwrighthq/rbac';
import { type ApprovalsConfig, approvalsConfig } from './config.mts';
import { requestCreated } from './events.mts';
import { approvalsPermissions } from './permissions.mts';
import { ApprovalService } from './services/approvals.mts';
import { RequestNotices } from './services/notices.mts';
import { APPROVAL_NOTICES, APPROVALS } from './tokens.mts';

/**
 * Registers the `approvals.*` leaves and binds `APPROVALS` and `APPROVAL_NOTICES`. A module that
 * requires `approvals` adds its kinds in its own `register()`. `boot` fails when a kind needs a
 * permission that no module registers, so a kind cannot exist that nobody can review.
 */
export const approvalsProvider = provider({
  name: 'approvals',
  requires: ['kernel', 'db', 'rbac', 'audit'],
  config: { section: 'approvals', schema: approvalsConfig },
  register(app) {
    app.get(PERMISSIONS).register(approvalsPermissions);
    const cfg = app.get(CONFIG).section<ApprovalsConfig>('approvals');
    app.singleton(
      APPROVALS,
      (c) =>
        new ApprovalService(
          {
            get db() {
              return c.get(DB);
            },
            get rbac() {
              return c.get(RBAC);
            },
            get audit() {
              return c.get(AUDIT);
            },
            get clock() {
              return c.get(CLOCK);
            },
            get events() {
              return c.get(EVENTS);
            },
          },
          cfg,
        ),
    );
    app.singleton(
      APPROVAL_NOTICES,
      (c) =>
        new RequestNotices({
          get db() {
            return c.get(DB);
          },
          kind: (name) => c.get(APPROVALS).kinds().find((k) => k.kind === name),
          ...(c.has(LOGGER) ? { log: c.get(LOGGER) } : {}),
        }),
    );
  },
  boot(app) {
    // Every replica adds the handler: the record of each recipient keeps one send per user.
    app.get(EVENTS).on(requestCreated, async (created) => void (await app.get(APPROVAL_NOTICES).send(created)));
    const registry = app.get(PERMISSIONS);
    for (const kind of app.get(APPROVALS).kinds()) {
      if (registry.has(kind.permission)) continue;
      throw new BootError(
        'approvals.kind.permission',
        `Boot failed in module "approvals": kind "${kind.kind}" needs permission "${kind.permission}", which no module registers. Register it with app.get(PERMISSIONS).register(definePermissions(...)).`,
        { context: { module: 'approvals', kind: kind.kind, permission: kind.permission } },
      );
    }
  },
});
