// Key families: one registry entry for many keys. The patterns are the ones of the Python
// registry (`launchwright.config.services.registry`), so both languages accept the same keys.
import { LaunchwrightError } from '@launchwrighthq/kernel';

/**
 * A family key: `<module>.<segment>...`, where a segment after the module may be `{name}` or
 * `prefix_{name}`, for example `recipe.auto_activate_{channel}`.
 */
export const FAMILY_PATTERN = /^[a-z][a-z0-9_-]*(\.([a-z][a-z0-9_]*|([a-z][a-z0-9_]*_)?\{[a-z][a-z0-9_]*\}))+$/;

/** The text that one `{name}` segment of a family matches. */
export const FAMILY_PART = /^[a-z0-9][a-z0-9_-]*$/;

/** One family segment: `{name}` or `prefix_{name}`. Group 1 is the prefix, group 2 the name. */
const PART_SEGMENT = /^([a-z][a-z0-9_]*_)?\{([a-z][a-z0-9_]*)\}$/;

/** The allowed values of some family parts, by part name. */
export type FamilyParts = Readonly<Record<string, readonly string[]>>;

/** True for a key with `{name}` segments, for example `proxy.share.{provider}`. */
export function isFamilyKey(key: string): boolean {
  return key.includes('{');
}

/** The names of the `{name}` segments of a family, in key order. */
export function familyParts(pattern: string): string[] {
  return pattern.split('.').flatMap((segment) => {
    const name = PART_SEGMENT.exec(segment)?.[2];
    return name === undefined ? [] : [name];
  });
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');

/** The regex of the member keys of a family. A part in `parts` matches its values only. */
export function familyRegex(pattern: string, parts: FamilyParts = {}): RegExp {
  const segments = pattern.split('.').map((segment) => {
    const found = PART_SEGMENT.exec(segment);
    if (!found) return escape(segment);
    const allowed = parts[found[2] as string];
    const part = allowed && allowed.length > 0 ? allowed.map(escape).join('|') : '[a-z0-9][a-z0-9_-]*';
    return `${escape(found[1] ?? '')}(${part})`;
  });
  return new RegExp(`^${segments.join('\\.')}$`);
}

/**
 * The allowed values of each named part of family `key`, sorted. Throws `config.registry.parts`
 * for a name that is not a part of the key, an empty list or a value that a part cannot hold.
 */
export function familyPartsOf(key: string, parts: FamilyParts = {}): Record<string, string[]> {
  const names = new Set(familyParts(key));
  const out: Record<string, string[]> = {};
  for (const name of Object.keys(parts).sort()) {
    const allowed = [...new Set(parts[name])].sort();
    if (!names.has(name) || allowed.length === 0 || !allowed.every((v) => FAMILY_PART.test(v))) {
      throw new LaunchwrightError('config.registry.parts', `Config key "${key}" restricts the part "${name}". Name a part of the key and give one or more lower-case values.`, {
        context: { key, part: name },
      });
    }
    out[name] = allowed;
  }
  return out;
}

/**
 * The key of one member of a family: `familyKey('proxy.share.{provider}', { provider: 'webshare' })`
 * gives `proxy.share.webshare`. Throws `config.family.part` for a missing or bad part.
 */
export function familyKey(pattern: string, parts: Readonly<Record<string, string>>): string {
  return pattern
    .split('.')
    .map((segment) => {
      const found = PART_SEGMENT.exec(segment);
      if (!found) return segment;
      const name = found[2] as string;
      const value = parts[name];
      if (value === undefined || !FAMILY_PART.test(value)) {
        throw new LaunchwrightError('config.family.part', `The family "${pattern}" needs the part "${name}" in lower case (pattern ${FAMILY_PART.source}).`, {
          context: { key: pattern, part: name },
        });
      }
      return `${found[1] ?? ''}${value}`;
    })
    .join('.');
}
