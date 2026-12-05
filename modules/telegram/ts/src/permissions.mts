// The permission leaves of `telegram`.
import { definePermissions } from '@launchwrighthq/rbac';

/**
 * - `telegram.bots.read`: see the bots, their webhook state and their checklist.
 * - `telegram.bots.write`: add, adopt and turn off bots, sync menus and webhooks.
 *
 * Campaigns are the `broadcasts` module, with its own leaves.
 */
export const telegramBotPermissions = definePermissions('telegram.bots', ['read', 'write']);
export const telegramPermissions = [telegramBotPermissions];
