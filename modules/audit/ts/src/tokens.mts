import { token } from '@launchwrighthq/kernel';
import type { AuditLog } from './services/types.mts';

/** The audit log of the app. */
export const AUDIT = token<AuditLog>('audit');
