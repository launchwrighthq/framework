// The answers of the partner bot commands: plain text in English, like the answers of the
// `telegram` role commands. A project that wants other words writes its own commands on the
// services of `partners`.
import type { PartnerListRow } from '../../services/partners.mts';
import type { SignInLink } from '../../services/sign-in.mts';

/** A time as an operator reads it: date and time in UTC, to the minute. */
export const utc = (d: Date): string => d.toISOString().replace('T', ' ').slice(0, 16);

const STATE: Record<string, string> = { active: 'on', inactive: 'off', removed: 'removed' };

export const NO_HOST = 'The partner console has no address here. Set config partners.host.';

/** The partner list of `/partners`. */
export function listText(rows: readonly PartnerListRow[], total: number): string {
  if (rows.length === 0) return 'Partners (0)\nNone yet. Add one with /partner_add.';
  const lines = rows.map((p) => `[${STATE[p.status] ?? p.status}] ${p.name} (${p.slug}), owner ${p.ownerName ?? p.ownerEmail ?? p.ownerId}, members ${p.members}`);
  const more = total > rows.length ? [`and ${total - rows.length} more in the console`] : [];
  return [`Partners (${total})`, ...lines, ...more].join('\n');
}

/** The answer of `/partner_status <slug>`. */
export function statusText(p: PartnerListRow): string {
  return [
    `${p.name} (${p.slug})`,
    `State: ${STATE[p.status] ?? p.status}${p.removedAt !== null ? `, removed ${utc(p.removedAt)} UTC` : ''}`,
    `Owner: ${p.ownerName ?? p.ownerEmail ?? p.ownerId}`,
    `Members: ${p.members}`,
    `Created: ${utc(p.createdAt)} UTC`,
  ].join('\n');
}

/** The welcome message of a new partner, for the operator to forward to the owner. */
export function welcomeText(f: { name: string; slug: string; userId: string; email: string | null; link: SignInLink }): string {
  const account = ['Your account', `ID: ${f.userId}`, ...(f.email !== null ? [`Email: ${f.email}`] : [])].join('\n');
  const console =
    f.link.url === null
      ? NO_HOST
      : ['Partner console', `This link signs in once, until ${utc(f.link.expiresAt)} UTC:`, f.link.url, 'After that, send /partner_login to this bot for a new link.'].join('\n');
  return [`Welcome to the partner program, ${f.name} (${f.slug})`, account, console].join('\n\n');
}

/** The answer of `/partner_login`. */
export function loginText(link: SignInLink, lifeMinutes: number): string {
  if (link.url === null) return NO_HOST;
  return ['Partner console', `This link opens once and expires in ${lifeMinutes} minutes. Do not forward it.`, link.url].join('\n');
}
