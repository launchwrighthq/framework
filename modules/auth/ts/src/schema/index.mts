// The tables of `auth`, exported as `@launchwrighthq/auth/schema`.
import { devices, visitors } from './devices.mts';
import { emailCodes, magicLinks, recoveryCodes, totp } from './challenges.mts';
import { consoleLinks } from './console-links.mts';
import { events, linkTokens, merges } from './ledger.mts';
import { sessions, trustedBrowsers } from './sessions.mts';
import { identities, users } from './users.mts';

export { devices, type FirstTouch, visitors } from './devices.mts';
export { DEVICE_IP_INDEXES_SQL } from './devices-upgrade.mts';
export { emailCodes, magicLinks, recoveryCodes, totp } from './challenges.mts';
export { type ConsoleLinkIntent, consoleLinks } from './console-links.mts';
export { events, linkTokens, type MergePlan, merges } from './ledger.mts';
export type { Place } from './place.mts';
export { sessions, trustedBrowsers } from './sessions.mts';
export { identities, users } from './users.mts';

/** Every table of `auth`, in the order that `createTables` needs. */
export const authTables = [users, identities, visitors, devices, sessions, magicLinks, emailCodes, totp, recoveryCodes, trustedBrowsers, linkTokens, merges, events, consoleLinks];
