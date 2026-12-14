// The leaves of the partner console. A leaf names what a person may do inside one partner. It is
// a second vocabulary beside the operator leaves of `rbac`: the owner holds every leaf, a member
// holds a stored set, and a product adds the leaves of its own partner pages.
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** The framework leaves, one group per page of the partner console, in sidebar order. */
export const PARTNER_LEAF_NAMES = [
  'overview.read',
  'links.read',
  'links.write',
  'landings.write',
  'campaigns.read',
  'campaigns.write',
  'goals.read',
  'goals.write',
  'events.read',
  'users.read',
  'broadcasts.read',
  'broadcasts.write',
  'payments.read',
  'settlements.read',
  'settlements.write',
  'integrations.read',
  'integrations.write',
  'domains.read',
  'domains.write',
  'members.read',
  'members.write',
] as const;

const LEAF = /^[a-z][a-z0-9_-]*\.[a-z][a-z0-9_]*$/;

/** The leaves of the app: the framework leaves, then each product leaf in registration order. */
export class PartnerLeafRegistry {
  private readonly leaves: string[] = [...PARTNER_LEAF_NAMES];

  /** Adds product leaves. A leaf that is not `area.verb` or that the registry holds throws `partners.leaf.invalid`. */
  register(...leaves: string[]): this {
    for (const leaf of leaves) {
      if (!LEAF.test(leaf) || this.leaves.includes(leaf)) {
        throw new LaunchwrightError('partners.leaf.invalid', `Partner leaf "${leaf}" is not a new leaf such as reports.read.`, { context: { leaf } });
      }
      this.leaves.push(leaf);
    }
    return this;
  }

  all(): readonly string[] {
    return this.leaves;
  }

  has(leaf: string): boolean {
    return this.leaves.includes(leaf);
  }

  /** The leaves of a stored set that the registry holds, in registry order. An unknown string drops out. */
  setOf(values: readonly string[]): string[] {
    const held = new Set(values);
    return this.leaves.filter((leaf) => held.has(leaf));
  }
}

/** True when `held` holds `leaf`, or any leaf of a list. */
export function holdsLeaf(held: ReadonlySet<string>, leaf: string | readonly string[]): boolean {
  return typeof leaf === 'string' ? held.has(leaf) : leaf.some((l) => held.has(l));
}
