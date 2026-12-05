// @launchwrighthq/mail/console: the console endpoints of `mail`.
import type { ConsoleExtension } from '@launchwrighthq/console';
import { definePermissions } from '@launchwrighthq/rbac';
import { listOutbox, resendOutbox } from './http/outbox.mts';

export { outboxRowSchema, type OutboxRowView } from './http/outbox.mts';

/** `mail.read`: read the outbox rows. `mail.send`: send a row again. */
export const mailConsolePermissions = definePermissions('mail', ['read', 'send']);

/**
 * `GET /v1/console/mail/outbox` and `POST /v1/console/mail/outbox/:id/resend`.
 * Pass it to `consoleRoutes(app, { extensions: [mailConsole] })`.
 */
export const mailConsole: ConsoleExtension = {
  module: 'mail',
  permissions: [mailConsolePermissions],
  endpoints(a) {
    a.get('/mail/outbox', listOutbox, { id: 'console.mail.outbox.list' });
    a.post('/mail/outbox/:id/resend', resendOutbox, { id: 'console.mail.outbox.resend' });
  },
};
