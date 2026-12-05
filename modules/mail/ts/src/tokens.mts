import { token } from '@launchwrighthq/kernel';
import type { MailManager } from './services/manager.mts';

/** The mail module: `app.get(MAIL).driver()` gives the default transport. */
export const MAIL = token<MailManager>('mail');
