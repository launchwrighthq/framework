// The routes of the `console` module. Config `console.routes` moves, turns off or
// replaces each one by id, and sets the auth methods of the group.
import { type ApiBuilder, applyRouteConfig, type Handler, moduleRoutes, type ModuleRouteTable } from '@launchwrighthq/http';
import type { Container } from '@launchwrighthq/kernel';
import { PERMISSIONS, type PermissionSet } from '@launchwrighthq/rbac';
import { assignEndpoint, listAdminsEndpoint, unassignEndpoint } from './http/admins.mts';
import { createKeyEndpoint, listKeysEndpoint, revokeKeyEndpoint } from './http/keys.mts';
import { meEndpoint } from './http/me.mts';
import { getPreference, putPreference } from './http/preferences.mts';
import { createRoleEndpoint, deleteRoleEndpoint, grantEndpoint, listRolesEndpoint, revokeEndpoint } from './http/roles.mts';
import { listSettingsEndpoint, resetSettingEndpoint, setSettingEndpoint, settingHistoryEndpoint } from './http/settings.mts';
import { consoleInfo, consoleSettings, type OperatorProfileSource } from './services/info.mts';

/** The header that carries the release id on each answer. The `http` module sets it from the stamp. */
export const RELEASE_HEADER = 'x-lw-release';

/**
 * The console endpoints of one module. A module gives its own from `@launchwrighthq/<m>/console`
 * (for example `auditConsole`, `authConsole`). Route ids start with `console.<module>.`.
 */
export interface ConsoleExtension {
  readonly module: string;
  /** Leaves that only the console endpoints of the module use. `consoleRoutes` registers them. */
  readonly permissions?: readonly PermissionSet[];
  endpoints(a: ApiBuilder): void;
  /** The name and the email of a console operator, for the sidebar footer. The first extension that gives it answers. */
  readonly operator?: OperatorProfileSource;
}

export interface ConsoleRoutesOptions {
  /** The endpoints of optional modules. A project passes the extensions of the modules it installs. */
  extensions?: readonly ConsoleExtension[];
  /** The API version of the console routes. Default `v1`. */
  version?: string;
}

/**
 * The console routes under `/v1/console`: `me`, preferences, roles and admins (`rbac`), settings
 * (`config`) and API keys (`api`), plus the endpoints of each extension.
 * Call it after `app.boot()`, so `me` sees every installed module.
 */
export function consoleRoutes(app: Container, opts: ConsoleRoutesOptions = {}): ModuleRouteTable {
  const cfg = consoleSettings(app);
  const info = consoleInfo(app, (opts.extensions ?? []).map((ext) => ext.module));
  for (const ext of opts.extensions ?? []) for (const set of ext.permissions ?? []) app.get(PERMISSIONS).register(set);
  const table = moduleRoutes('console', (r) => {
    r.api(
      {
        version: opts.version ?? 'v1',
        name: 'console',
        ...(cfg.routes.auth !== undefined ? { auth: cfg.routes.auth } : {}),
      },
      (v) =>
        v.group({ prefix: '/console' }, (a) => {
          a.get('/me', meEndpoint(info, (opts.extensions ?? []).find((ext) => ext.operator !== undefined)?.operator), { id: 'console.me' });
          a.get('/preferences/:key', getPreference, { id: 'console.preferences.get' });
          a.put('/preferences/:key', putPreference, { id: 'console.preferences.put' });
          a.get('/roles', listRolesEndpoint, { id: 'console.roles.list' });
          a.post('/roles', createRoleEndpoint, { id: 'console.roles.create' });
          a.post('/roles/:id/grant', grantEndpoint, { id: 'console.roles.grant' });
          a.post('/roles/:id/revoke', revokeEndpoint, { id: 'console.roles.revoke' });
          a.post('/roles/:id/delete', deleteRoleEndpoint, { id: 'console.roles.delete' });
          a.get('/admins', listAdminsEndpoint, { id: 'console.admins.list' });
          a.post('/admins/assign', assignEndpoint, { id: 'console.admins.assign' });
          a.post('/admins/unassign', unassignEndpoint, { id: 'console.admins.unassign' });
          a.get('/settings', listSettingsEndpoint, { id: 'console.settings.list' });
          a.put('/settings/:key', setSettingEndpoint, { id: 'console.settings.set' });
          a.post('/settings/:key/reset', resetSettingEndpoint, { id: 'console.settings.reset' });
          a.get('/settings/:key/history', settingHistoryEndpoint, { id: 'console.settings.history' });
          a.get('/api-keys', listKeysEndpoint, { id: 'console.keys.list' });
          a.post('/api-keys', createKeyEndpoint, { id: 'console.keys.create' });
          a.post('/api-keys/:id/revoke', revokeKeyEndpoint, { id: 'console.keys.revoke' });
          for (const ext of opts.extensions ?? []) ext.endpoints(a);
        }),
    );
  });
  return applyRouteConfig(table, {
    ...(cfg.routes.prefix !== undefined ? { prefix: cfg.routes.prefix } : {}),
    ...(cfg.routes.disable !== undefined ? { disable: cfg.routes.disable } : {}),
    ...(cfg.routes.replace !== undefined ? { replace: cfg.routes.replace as Record<string, Handler> } : {}),
  });
}
