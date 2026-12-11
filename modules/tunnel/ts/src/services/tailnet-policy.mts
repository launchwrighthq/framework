// The dev policy of the dev tailnet, the check that a live policy holds only dev items, and the
// difference between the two. No HTTP here: `tailnet-policy-http.mts` reads and writes the policy.
import type { MachineConfig } from './machine-file.mts';

/** A tailnet policy file as JSON. */
export type PolicyFile = Record<string, unknown>;

/**
 * The SSH rule of the default policy of a new tailnet, from the Tailscale page "Allow all
 * (default ACL)" of https://tailscale.com/kb/1192/acl-samples. Its other rule, `acls` from `*` to
 * `*:*`, needs no entry: a rule between `*` and the dev names is a dev rule.
 */
const DEFAULT_SSH = { action: 'check', src: ['autogroup:member'], dst: ['autogroup:self'], users: ['autogroup:nonroot', 'root'] };

/** The sections that hold dev items. An item of each other section is foreign. */
const DEV_SECTIONS = new Set(['tagOwners', 'grants', 'acls', 'ssh']);
const GRANT_KEYS = new Set(['src', 'dst', 'ip']);
const ACL_KEYS = new Set(['action', 'src', 'dst', 'proto']);

/** The owner of each dev tag and the source of the device grant: each member device of the tailnet. */
export const POLICY_OWNER = 'autogroup:member';

/** Each tag of the machine: the tags of a surface instance, a broker instance and a rented host. */
export function devTags(machine: MachineConfig): string[] {
  return [...new Set([...machine.tags, ...machine.fleet.brokerTags, ...machine.fleet.hostTags])];
}

/**
 * The dev policy for the tags of the machine config. The member devices reach a surface instance
 * and the broker instance. A rented host reaches the broker instance on `brokerPorts` only, and
 * nothing reaches a rented host. The broker can get any HTTPS port of the driver: an open tunnel
 * of its daemon takes the next free one.
 */
export function tailnetPolicy(machine: MachineConfig, brokerPorts: readonly number[]): PolicyFile {
  const { brokerTags, hostTags } = machine.fleet;
  return {
    tagOwners: Object.fromEntries(devTags(machine).map((tag) => [tag, [POLICY_OWNER]])),
    grants: [
      { src: [POLICY_OWNER], dst: [...new Set([...machine.tags, ...brokerTags])], ip: ['*'] },
      { src: [...hostTags], dst: [...brokerTags], ip: [...new Set(brokerPorts)].map((port) => `tcp:${port}`) },
    ],
  };
}

/** One item of a policy: its section and its text, such as `tagOwners` and `tag:dev: ["autogroup:member"]`. */
export interface PolicyItem {
  section: string;
  text: string;
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
}

/** The items of `policy`: one per tag owner entry, rule or entry of each section. */
export function policyItems(policy: PolicyFile): PolicyItem[] {
  return Object.entries(policy).flatMap(([section, value]) => {
    if (Array.isArray(value)) return value.map((entry) => ({ section, text: canonical(entry) }));
    if (value !== null && typeof value === 'object') return Object.entries(value).map(([key, entry]) => ({ section, text: `${key}: ${canonical(entry)}` }));
    return [{ section, text: canonical(value) }];
  });
}

const strings = (value: unknown): string[] | undefined => (Array.isArray(value) && value.every((v) => typeof v === 'string') ? value : undefined);

/** The host of an `acls` destination `<host>:<ports>`. */
const aclHost = (dst: string): string => dst.slice(0, Math.max(0, dst.lastIndexOf(':')));

function devRule(rule: unknown, keys: ReadonlySet<string>, isDev: (name: string) => boolean, dstName: (dst: string) => string): boolean {
  if (rule === null || typeof rule !== 'object' || Array.isArray(rule)) return false;
  const r = rule as Record<string, unknown>;
  const src = strings(r.src);
  const dst = strings(r.dst);
  if (src === undefined || dst === undefined || Object.keys(r).some((key) => !keys.has(key))) return false;
  return src.every(isDev) && dst.every((d) => isDev(dstName(d)));
}

function devOwner(owner: unknown, tags: readonly string[]): boolean {
  if (typeof owner !== 'string') return false;
  if (owner.startsWith('group:')) return false;
  return !owner.startsWith('tag:') || tags.includes(owner);
}

/** True when one entry of a dev section names only the dev tags, `autogroup:member` and `*`. */
function devEntry(section: string, key: string | undefined, entry: unknown, tags: readonly string[]): boolean {
  const isDev = (name: string): boolean => name === '*' || name === 'autogroup:member' || tags.includes(name);
  if (section === 'tagOwners') return key !== undefined && tags.includes(key) && (strings(entry)?.every((o) => devOwner(o, tags)) ?? false);
  if (section === 'grants') return devRule(entry, GRANT_KEYS, isDev, (d) => d);
  if (section === 'acls') return devRule(entry, ACL_KEYS, isDev, aclHost) && (entry as Record<string, unknown>).action === 'accept';
  return canonical(entry) === canonical(DEFAULT_SSH);
}

/**
 * The items of `live` outside the dev set, as `<section> <item>` lines. The dev set: tag owners
 * of the dev tags, grants and `acls` rules between `autogroup:member`, the dev tags and `*`, and
 * the rules of the default policy of a new tailnet. Each other tag, group, host alias, posture,
 * SSH rule or section is foreign.
 */
export function foreignItems(live: PolicyFile, tags: readonly string[]): string[] {
  const out: string[] = [];
  for (const [section, value] of Object.entries(live)) {
    if (value === null || (Array.isArray(value) && value.length === 0)) continue;
    const isTable = typeof value === 'object' && !Array.isArray(value);
    const entries: Array<[string | undefined, unknown]> = Array.isArray(value) ? value.map((e) => [undefined, e]) : isTable ? Object.entries(value as object) : [[undefined, value]];
    for (const [key, entry] of entries) {
      if (DEV_SECTIONS.has(section) && devEntry(section, key, entry, tags)) continue;
      out.push(`${section} ${key === undefined ? canonical(entry) : `${key}: ${canonical(entry)}`}`);
    }
  }
  return out;
}

/** One line of the difference: `-` for an item that the write removes, `+` for one that it adds. */
export interface PolicyChange {
  change: '+' | '-';
  section: string;
  text: string;
}

/** What a write of `dev` changes in `live`: the items of `live` that `dev` lacks, then the items of `dev` that `live` lacks. */
export function policyDifference(live: PolicyFile, dev: PolicyFile): PolicyChange[] {
  const key = (i: PolicyItem): string => `${i.section} ${i.text}`;
  const liveItems = policyItems(live);
  const devItems = policyItems(dev);
  const inDev = new Set(devItems.map(key));
  const inLive = new Set(liveItems.map(key));
  return [
    ...liveItems.filter((i) => !inDev.has(key(i))).map((i) => ({ change: '-' as const, ...i })),
    ...devItems.filter((i) => !inLive.has(key(i))).map((i) => ({ change: '+' as const, ...i })),
  ];
}
