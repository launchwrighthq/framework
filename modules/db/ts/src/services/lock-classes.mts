// The registry of Postgres advisory lock classes. The numbers live
// in `fixtures/lock-classes.json` of the module, which the Python package reads too.
import { readFileSync } from 'node:fs';
import { LaunchwrightError, moduleFixture } from '@launchwrighthq/kernel';

/** A lock class name to its number: `<module>.<purpose>` to a positive int4. */
export type LockClasses = Readonly<Record<string, number>>;

const NAME = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/;
const INT4_MAX = 2_147_483_647;

function invalid(message: string, context: Record<string, unknown>): LaunchwrightError {
  return new LaunchwrightError('db.lock.invalid', message, { context });
}

/**
 * Checks a parsed registry and returns it frozen. Throws `db.lock.invalid` for a bad name or
 * number, and `db.lock.duplicate` when two classes share one number.
 */
export function checkLockClasses(raw: unknown): LockClasses {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw invalid('The lock registry must be a JSON object.', { type: typeof raw });
  const owners = new Map<number, string>();
  for (const [name, value] of Object.entries(raw)) {
    if (!NAME.test(name)) throw invalid(`The lock class name ${name} is not <module>.<purpose>.`, { name });
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > INT4_MAX) {
      throw invalid(`The lock class ${name} needs an integer from 1 to ${INT4_MAX}.`, { name, value });
    }
    const owner = owners.get(value);
    if (owner !== undefined) {
      throw new LaunchwrightError('db.lock.duplicate', `The lock classes ${owner} and ${name} share the number ${value}.`, { context: { number: value, classes: [owner, name] } });
    }
    owners.set(value, name);
  }
  return Object.freeze({ ...(raw as Record<string, number>) });
}

/** Reads and checks the registry file. Throws `db.lock.read` when the file is missing or not JSON. */
export function readLockClasses(file: URL = moduleFixture(import.meta.url, 'lock-classes.json')): LockClasses {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (cause) {
    throw new LaunchwrightError('db.lock.read', `Cannot read the lock registry ${file.href}.`, { cause, context: { file: file.href } });
  }
  return checkLockClasses(raw);
}

/** Every advisory lock class of the framework. Each module takes its lock numbers from here. */
export const LOCK_CLASSES: LockClasses = readLockClasses();

/** The number of lock class `name`. Throws `db.lock.unknown` for a name the registry does not hold. */
export function lockClass(name: string): number {
  const value = LOCK_CLASSES[name];
  if (value === undefined) throw new LaunchwrightError('db.lock.unknown', `The lock registry holds no class ${name}.`, { context: { name } });
  return value;
}
