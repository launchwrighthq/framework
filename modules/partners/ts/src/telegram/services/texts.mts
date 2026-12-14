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

/** The pages of the partner console that `/partner_documentation` names, under its host. */
export const DOC_PAGES = { api: '/integrations/docs', guide: '/integrations' } as const;

/**
 * The answer of `/partner_documentation [slug]`: the API docs page and the setup guide of the
 * partner console. A partner opens them after sign-in, so the answer says how to sign in.
 */
export function documentationText(host: string | undefined, partner: Pick<PartnerListRow, 'name' | 'slug' | 'apiEnabled'> | null): string {
  if (host === undefined) return NO_HOST;
  const head = partner === null ? 'Partner documentation' : `Partner documentation for ${partner.name} (${partner.slug})`;
  const lines = [
    head,
    `API docs: https://${host}${DOC_PAGES.api}`,
    `Setup guide of postbacks: https://${host}${DOC_PAGES.guide} (the Setup guide button gives the guide with the links and events of the partner)`,
    'Both pages open after sign-in. The owner or a member sends /partner_login to this bot for a link.',
  ];
  if (partner !== null && !partner.apiEnabled) lines.push(`The API of ${partner.slug} is off, so its API docs page answers only after an operator turns the API on.`);
  return lines.join('\n');
}
