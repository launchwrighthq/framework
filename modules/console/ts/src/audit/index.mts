// @launchwrighthq/console/audit: the console endpoints of the `audit` module.
// They live in console, because console depends on audit and audit must not depend on console.
import type { ConsoleExtension } from '../routes.mts';
import { definePermissions } from '@launchwrighthq/rbac';
import { auditFiltersEndpoint, listAuditEndpoint } from './http/audit.mts';

export {
  AUDIT_FILTER_FIELDS,
  AUDIT_ORDERS,
  type AuditFilterField,
  auditFiltersSchema,
  type AuditFiltersView,
  type AuditOrderView,
  auditPageSchema,
  type AuditPageView,
  auditRowSchema,
  type AuditRowView,
} from './http/audit.mts';

/** `audit.read`: read the audit log of the tenant in the console. */
export const auditConsolePermissions = definePermissions('audit', ['read']);

/** `GET /v1/console/audit` and `GET /v1/console/audit/filters`. Pass it to `consoleRoutes(app, { extensions: [auditConsole] })`. */
export const auditConsole: ConsoleExtension = {
  module: 'audit',
  permissions: [auditConsolePermissions],
  endpoints(a) {
    a.get('/audit', listAuditEndpoint, { id: 'console.audit.list' });
    a.get('/audit/filters', auditFiltersEndpoint, { id: 'console.audit.filters' });
  },
};
