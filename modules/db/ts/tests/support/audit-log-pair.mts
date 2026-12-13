import { col, table } from '../../src/index.mts';

/** A framework table and a product table with one default name, `audit_log`. Importing this file registers both. */
export const auditLog = table('audit', 'log', { id: col.id(), action: col.text() });
export const productAuditLog = table('app', 'audit_log', { id: col.id(), kind: col.text() });

/** The map that gives the framework table its own name, so the pair passes under `renameBy: 'identity'`. */
export const AUDIT_MAP = { audit: { log: 'audit_events' } };
