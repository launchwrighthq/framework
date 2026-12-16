// The operator template `.env.ci.example`: its text from the registry and an existing file, and
// the keys of a hand-written file that the registry does not give. A finding names keys, never a value.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parse, TomlError } from 'smol-toml';
import { declaredKey, type EnvRegistry } from './registry.mts';
import { environmentSuffix } from './run-keys.mts';
import { type CiExtraLine, launcherKey, operatorKey, renderCiTemplate } from './template.mts';

export const CI_TEMPLATE = '.env.ci.example';

const KEY_LINE = /^([A-Za-z_][A-Za-z0-9_]*)=/;

/**
 * The key lines of `text` with the title of the block that holds each one, and the comment line
 * directly above each one. A `#` line that opens a block is its header. A key before any header
 * has the block `Other`.
 */
function keyLines(text: string): CiExtraLine[] {
  const out: CiExtraLine[] = [];
  let block = 'Other';
  let opensBlock = true;
  let comment: string | undefined;
  for (const line of text.split(/\r?\n/)) {
    const key = KEY_LINE.exec(line);
    if (key) out.push(comment === undefined ? { key: key[1]!, block, line } : { key: key[1]!, block, line, comment });
    else if (opensBlock && line.startsWith('# ')) block = line.slice(2);
    comment = !key && !opensBlock && line.startsWith('#') ? line : undefined;
    opensBlock = line.trim() === '';
  }
  return out;
}

/** The key lines of an existing `.env.ci.example` that are not operator, both, tool or launcher keys of the registry. */
export function ciExtraLines(reg: EnvRegistry, text: string): CiExtraLine[] {
  return keyLines(text).filter(({ key }) => {
    const declared = declaredKey(reg, key);
    return declared === undefined || (!operatorKey(declared) && !launcherKey(declared));
  });
}

/** The text of `.env.ci.example`: the operator, both and tool keys, then the extra key lines of `existing`. */
export function ciTemplateText(reg: EnvRegistry, existing?: string): string {
  return renderCiTemplate(reg, existing === undefined ? [] : ciExtraLines(reg, existing));
}

/**
 * True when `name` is `<KEY>_<ENVIRONMENT>` for a declared `<KEY>` and an environment of
 * `environments`. The environment part is upper case, with `-` as `_`.
 */
export function isEnvironmentKey(reg: EnvRegistry, name: string, environments: string[]): boolean {
  return environments.some((env) => {
    const suffix = `_${environmentSuffix(env)}`;
    return name.endsWith(suffix) && name.length > suffix.length && declaredKey(reg, name.slice(0, -suffix.length)) !== undefined;
  });
}

/** The environment names of `deploy/environments.toml` under `root`. A missing file gives none. */
export async function deployEnvironments(root: string): Promise<string[]> {
  const file = join(root, 'deploy', 'environments.toml');
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new LaunchwrightError('env.environments.read', `cannot read ${file}`, { cause: error, context: { file } });
  }
  let doc: Record<string, unknown>;
  try {
    doc = parse(text) as Record<string, unknown>;
  } catch (error) {
    if (!(error instanceof TomlError)) throw error;
    // A TomlError quotes the source line. Keep only its position, and no cause.
    throw new LaunchwrightError('env.environments.read', `${file}: not valid TOML: line ${error.line}, column ${error.column}`, { context: { file } });
  }
  const table = doc.environments;
  return typeof table === 'object' && table !== null && !Array.isArray(table) ? Object.keys(table) : [];
}
