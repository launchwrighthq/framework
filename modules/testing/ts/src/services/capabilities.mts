// The host capabilities that a test declares with `needs(...)` (Vitest) or
// `@pytest.mark.needs(...)` (pytest). `lw test` probes each declared name once before the run; the
// Python twin is `launchwright/testing/services/capabilities.py`.
import { accessSync, constants, existsSync, readFileSync, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { rawFs } from './raw-fs.mts';

/** Gives null when the host has the capability, else the reason that it is missing. */
export type CapabilityProbe = () => string | null;
export type CapabilityProbes = Readonly<Record<string, CapabilityProbe>>;

/** The env variable in which `lw test` gives the runners the names that it found present. */
export const CAPABILITIES_ENV = 'LW_TEST_CAPABILITIES';

const CGROUP_ROOT = '/sys/fs/cgroup';

/** The access errors that say no: no such path, no permission, a file in the path, a read-only mount. */
const DENIED = ['ENOENT', 'EACCES', 'ENOTDIR', 'EROFS', 'EPERM'];

/** Whether this process may use `path` in `mode`. An error other than a denial throws `testing.capability.probe`. */
function allowed(path: string, mode: number): boolean {
  try {
    accessSync(path, mode);
    return true;
  } catch (cause) {
    if (DENIED.includes((cause as NodeJS.ErrnoException).code ?? '')) return false;
    throw new LaunchwrightError('testing.capability.probe', `Cannot check ${path}: ${(cause as Error).message}`, { cause, context: { path } });
  }
}

function usableFile(path: string, mode: number): boolean {
  return allowed(path, mode) && statSync(path).isFile();
}

/** A probe that finds the executable `name` on `PATH`. */
export function binaryProbe(name: string, env: Record<string, string | undefined> = process.env): CapabilityProbe {
  return () => ((env.PATH ?? '').split(delimiter).some((dir) => dir !== '' && usableFile(join(dir, name), constants.X_OK)) ? null : `no ${name} on PATH`);
}

/**
 * cgroup v2 at `/sys/fs/cgroup`, and the cgroup of this process and its `cgroup.subtree_control`
 * are writable: systemd delegated the cgroup to the user. The read goes past the test host guard.
 */
export function cgroup2Delegated(): string | null {
  if (!usableFile(join(CGROUP_ROOT, 'cgroup.controllers'), constants.R_OK)) return `no cgroup v2 at ${CGROUP_ROOT}`;
  let own: string | undefined;
  try {
    own = /^0::(.*)$/m.exec(rawFs().readFileSync('/proc/self/cgroup', 'utf8'))?.[1];
  } catch (cause) {
    return `cannot read /proc/self/cgroup: ${(cause as Error).message}`;
  }
  if (own === undefined) return '/proc/self/cgroup names no cgroup v2 path';
  const dir = join(CGROUP_ROOT, own);
  for (const path of [dir, join(dir, 'cgroup.subtree_control')]) {
    if (!allowed(path, constants.W_OK)) return `${path} is not writable, so the cgroup is not delegated`;
  }
  return null;
}

/** The probe registry. The Python registry has the same names. */
export const CAPABILITY_PROBES: CapabilityProbes = {
  nft: binaryProbe('nft'),
  ip: binaryProbe('ip'),
  'cgroup2-delegated': cgroup2Delegated,
};

/** A probe for tests: null says present, a text is the reason that the capability is missing. */
export function fakeProbe(reason: string | null = null): CapabilityProbe {
  return () => reason;
}

const NEEDS_CALL = /\bneeds\(\s*((?:['"][^'"\n]+['"]\s*,?\s*)+)\)/g;
const NAME = /['"]([^'"\n]+)['"]/g;

/** The names of each `needs(...)` call with plain string arguments in the text of a test file. */
export function declaredNeeds(text: string): string[] {
  const names = [...text.matchAll(NEEDS_CALL)].flatMap((m) => [...(m[1] ?? '').matchAll(NAME)].map((n) => n[1] as string));
  return [...new Set(names)];
}

/**
 * The capabilities that each of `files` (paths from `root`) declares. A file without one, and a
 * file that is not on disk (its runner reports it), is left out.
 */
export function declaredIn(root: string, files: readonly string[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const file of files) {
    const path = join(root, file);
    if (!existsSync(path)) continue;
    const names = declaredNeeds(readFileSync(path, 'utf8'));
    if (names.length > 0) out[file] = names;
  }
  return out;
}

/** The names in `LW_TEST_CAPABILITIES`: `lw test` found them present, so a runner does not probe them again. */
export function presentFromEnv(env: Record<string, string | undefined>): Set<string> {
  return new Set((env[CAPABILITIES_ENV] ?? '').split(',').map((n) => n.trim()).filter((n) => n !== ''));
}

export interface CapabilityCheck {
  /** The declared names that the host has, sorted. */
  present: string[];
  /** `testing.capability.unknown` or `testing.capability.missing` with the tests, else null. */
  error: LaunchwrightError | null;
}

function testsOf(declared: Record<string, readonly string[]>, name: string): string[] {
  return Object.keys(declared).filter((test) => declared[test]?.includes(name));
}

/**
 * Probes each name of `declared` (test to names) once. A name in `known` counts as present and
 * is not probed. A name with no probe is `testing.capability.unknown`. A probe that gives a reason
 * is `testing.capability.missing`. Both errors name each test. A missing capability never skips.
 */
export function checkCapabilities(declared: Record<string, readonly string[]>, probes: CapabilityProbes = CAPABILITY_PROBES, known: ReadonlySet<string> = new Set()): CapabilityCheck {
  const names = [...new Set(Object.values(declared).flat())].sort();
  const unknown = names.filter((n) => !known.has(n) && !Object.hasOwn(probes, n));
  if (unknown.length > 0) {
    const lines = unknown.map((n) => `${n} (needed by ${testsOf(declared, n).join(', ')})`);
    const error = new LaunchwrightError('testing.capability.unknown', `No probe for the capability ${lines.join('; ')}. Use one of ${Object.keys(probes).sort().join(', ')}.`, {
      context: { capabilities: unknown },
    });
    return { present: [], error };
  }
  const present: string[] = [];
  const missing: string[] = [];
  for (const name of names) {
    const reason = known.has(name) ? null : (probes[name] as CapabilityProbe)();
    if (reason === null) present.push(name);
    else missing.push(`${name}: ${reason} (needed by ${testsOf(declared, name).join(', ')})`);
  }
  if (missing.length === 0) return { present, error: null };
  const error = new LaunchwrightError('testing.capability.missing', `The test host lacks a capability that a test needs. ${missing.join('; ')}. Run these tests on a host that has it; a test never skips.`, {
    context: { capabilities: missing },
  });
  return { present, error };
}
