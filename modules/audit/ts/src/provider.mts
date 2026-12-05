import { DB } from '@launchwrighthq/db';
import { CONFIG, provider } from '@launchwrighthq/kernel';
import { type AuditConfig, auditConfig } from './config.mts';
import { AuditService } from './services/audit-log.mts';
import { AUDIT } from './tokens.mts';

/** Binds `AUDIT` to the audit log on `DB`. It needs the `db` provider. */
export const auditProvider = provider({
  name: 'audit',
  requires: ['kernel', 'db'],
  config: { section: 'audit', schema: auditConfig },
  register(app) {
    app.singleton(AUDIT, (c) => new AuditService(c.get(DB), c.get(CONFIG).section<AuditConfig>('audit')));
  },
});
