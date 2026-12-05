import { posix } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** The name of the env file next to `compose.yml`. Compose reads it for `${...}` interpolation. */
export const ENV_FILE = '.env';

/**
 * Checks each bundle path before a target writes anything. A path must be relative, use `/`,
 * stay in the stack folder and not be the env file. Throws LaunchwrightError `monitoring.target.path`.
 */
export function checkPaths(files: Record<string, string>): string[] {
  const paths = Object.keys(files).sort();
  for (const p of paths) {
    const norm = posix.normalize(p);
    const bad = p === '' || p.includes('\\') || p.includes('\0') || posix.isAbsolute(p) || norm !== p || norm === '..' || norm.startsWith('../') || norm === ENV_FILE;
    if (bad) {
      throw new LaunchwrightError('monitoring.target.path', `The stack path "${p}" is absolute, not normal, leaves the stack folder or is the env file`, { context: { path: p } });
    }
  }
  return paths;
}

/**
 * The `.env` text for compose. Each value is single-quoted, so compose takes it as it is: a bcrypt
 * hash keeps its `$`. A value with a single quote or a line break cannot be written and throws
 * LaunchwrightError `monitoring.target.env` that names the variable, never the value.
 */
export function envFileText(env: Record<string, string>): string {
  const lines: string[] = [];
  for (const key of Object.keys(env).sort()) {
    const value = env[key] as string;
    if (!/^[A-Z_][A-Z0-9_]*$/.test(key)) {
      throw new LaunchwrightError('monitoring.target.env', `The env variable name ${key} is not upper case letters, digits and "_"`, { context: { key } });
    }
    if (/['\r\n]/.test(value)) {
      throw new LaunchwrightError('monitoring.target.env', `The value of ${key} holds a single quote or a line break, which the env file cannot hold`, { context: { key } });
    }
    lines.push(`${key}='${value}'`);
  }
  return lines.length === 0 ? '' : `${lines.join('\n')}\n`;
}

/** Replaces each env value in `text` with `[redacted]`, for a tool's output that may echo one. */
export function scrub(text: string, env: Record<string, string>): string {
  let out = text;
  for (const v of Object.values(env)) if (v !== '') out = out.split(v).join('[redacted]');
  return out;
}
