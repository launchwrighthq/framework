// The permission leaves of `console`.
import { definePermissions } from '@launchwrighthq/rbac';

/** `console.enter`: open the console. `GET /v1/console/me` and the preferences need it. */
export const consolePermissions = definePermissions('console', ['enter']);

/** `console.settings.read`, `console.settings.write`: read and change dynamic config. */
export const consoleSettingsPermissions = definePermissions('console.settings', ['read', 'write']);

/** `console.keys.read`, `console.keys.write`: list, create and revoke the API keys of the tenant. */
export const consoleKeysPermissions = definePermissions('console.keys', ['read', 'write']);

/** `console.analytics.read`: online users. */
export const consoleAnalyticsPermissions = definePermissions('console.analytics', ['read']);

/** Every permission set of the module, in the order the provider registers them. */
export const CONSOLE_PERMISSION_SETS = [
  consolePermissions,
  consoleSettingsPermissions,
  consoleKeysPermissions,
  consoleAnalyticsPermissions,
] as const;
