// @launchwrighthq/ratelimit/console: the console endpoints of the `ratelimit` module.
import type { ConsoleExtension } from '@launchwrighthq/console';
import { definePermissions } from '@launchwrighthq/rbac';
import { listPoliciesEndpoint } from './http/policies.mts';

export { bucketSchema, type BucketRowView, policiesSchema, type PoliciesView, policySchema, type PolicyRowView } from './http/policies.mts';

/** `ratelimit.read`: read the rate limit policies and their current buckets in the console. */
export const ratelimitConsolePermissions = definePermissions('ratelimit', ['read']);

/** `GET /v1/console/ratelimit/policies`. Pass it to `consoleRoutes(app, { extensions: [ratelimitConsole] })`. */
export const ratelimitConsole: ConsoleExtension = {
  module: 'ratelimit',
  permissions: [ratelimitConsolePermissions],
  endpoints(a) {
    a.get('/ratelimit/policies', listPoliciesEndpoint, { id: 'console.ratelimit.policies.list' });
  },
};
