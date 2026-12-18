// The staff of the showcase: roles with their leaves, operators who hold them, sessions of the
// operators on several devices, API keys and changed settings.
import { API_KEYS } from '@launchwrighthq/api';
import { SESSIONS, USERS } from '@launchwrighthq/auth';
import { CONFIG_REGISTRY, DYNAMIC_CONFIG } from '@launchwrighthq/config';
import { DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import type { Actor, App } from '@launchwrighthq/kernel';
import { PERMISSIONS, RBAC } from '@launchwrighthq/rbac';
import { SYSTEM } from '../../tests/support/playground.mts';
import { ago, type ShowcaseClock } from './clock.mts';
import { backdate, emailOf } from './people.mts';

const TENANT = DEFAULT_TENANT_ID;

/** Each role names the leaf prefixes it holds; `*` holds every leaf. */
const ROLES = [
  { slug: 'admin', label: 'Admin', prefixes: ['*'] },
  { slug: 'support', label: 'Support', prefixes: ['auth.', 'console.users', 'notify.', 'audit.'] },
  { slug: 'finance', label: 'Finance', prefixes: ['payments.', 'partners.', 'approvals.'] },
  { slug: 'marketing', label: 'Marketing', prefixes: ['broadcasts.', 'abtests.', 'modals.', 'audience.', 'referrals.'] },
  { slug: 'developer', label: 'Developer', prefixes: ['api.', 'webhooks.', 'queue.', 'console.queue', 'llm.', 'telegram.'] },
  { slug: 'viewer', label: 'Viewer', prefixes: ['.read'] },
] as const;

const OPERATORS = [
  { name: 'Elena Brooks', role: 'admin' },
  { name: 'Marcus Lee', role: 'support' },
  { name: 'Priya Shah', role: 'finance' },
  { name: 'Jonas Berg', role: 'marketing' },
  { name: 'Hana Sato', role: 'developer' },
  { name: 'Leo Martin', role: 'support' },
  { name: 'Ines Costa', role: 'viewer' },
] as const;

const DEVICES = [
  { device: 'Chrome on macOS', country: 'DE', city: 'Berlin', surface: 'browser' as const },
  { device: 'Safari on iPhone', country: 'DE', city: 'Hamburg', surface: 'browser' as const },
  { device: 'Firefox on Windows', country: 'PT', city: 'Lisbon', surface: 'browser' as const },
];

function leavesOf(all: readonly string[], prefixes: readonly string[]): string[] {
  if (prefixes.includes('*')) return [...all];
  return all.filter((leaf) => prefixes.some((p) => (p.startsWith('.') ? leaf.endsWith(p) : leaf.startsWith(p))));
}

export interface Staff {
  /** The operator who holds every leaf: the actor of the operator writes of the showcase. */
  owner: Actor;
  operators: Actor[];
}

/** The roles, the operators and their sessions. */
export async function seedStaff(app: App, clock: ShowcaseClock): Promise<Staff> {
  const rbac = app.get(RBAC);
  const all = app.get(PERMISSIONS).all();
  const roles = new Map<string, string>();
  for (const role of ROLES) {
    const made = await rbac.createRole(SYSTEM, { slug: role.slug, label: role.label });
    const leaves = leavesOf(all, role.prefixes);
    if (leaves.length > 0) await rbac.grant(SYSTEM, made.id, leaves);
    roles.set(role.slug, made.id);
  }
  const operators: Actor[] = [];
  for (const [i, op] of OPERATORS.entries()) {
    clock.at(ago(28 - i * 3));
    const user = await app.get(USERS).create(TENANT, { email: emailOf(op.name), displayName: op.name });
    await backdate(app, user.id, ago(28 - i * 3), ago(0, i));
    await rbac.assign(SYSTEM, user.id, roles.get(op.role) as string);
    for (const [n, d] of DEVICES.slice(0, 1 + (i % 3)).entries()) {
      clock.at(ago(i % 5, n * 4));
      await app.get(SESSIONS).create({ tenantId: TENANT, userId: user.id, method: 'email-otp', surface: d.surface, place: { country: d.country, city: d.city, device: d.device, ip: `198.51.100.${10 + i * 3 + n}` } });
    }
    operators.push({ userId: user.id, tenantId: TENANT, via: 'session' });
  }
  clock.reset();
  return { owner: operators[0] as Actor, operators };
}

/** API keys of the owner: one per use, one that expires soon. */
export async function seedApiKeys(app: App, staff: Staff): Promise<void> {
  const keys = app.get(API_KEYS);
  const names = ['Reporting export', 'Billing sync', 'Support desk', 'Data warehouse', 'Status page', 'Mobile build'];
  const scopes = app.get(PERMISSIONS).all().filter((l) => l.endsWith('.read')).slice(0, 4);
  for (const [i, name] of names.entries()) {
    await keys.create(staff.owner, { name, scopes: scopes.slice(0, 1 + (i % scopes.length)), ...(i === 5 ? { expiresAt: ago(-5) } : {}) });
  }
}

/**
 * Writes the value in force of the first plain boolean and number settings, so the Settings page
 * shows rows that an operator set, with their history, and no behaviour changes.
 */
export async function seedSettings(app: App, staff: Staff): Promise<void> {
  const config = app.get(DYNAMIC_CONFIG);
  const plain = [...app.get(CONFIG_REGISTRY).entries.values()].filter((e) => !e.family && !e.bootOnly && !e['secret'] && ['boolean', 'number'].includes(typeof e.default));
  for (const entry of plain.slice(0, 12)) await config.set(entry.key, entry.default, staff.owner.userId, 'Checked for the showcase');
}
