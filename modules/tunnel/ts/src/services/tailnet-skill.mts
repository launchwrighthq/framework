// The `lw-dev-tailnet` skill of this package, and its copy in the skills folder of any project.
// The package copy is the one source: `lw harness sync` and `lw-tailnet skill install` copy it as it is.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { writeAtomic } from './private-files.mts';

export const SKILL_NAME = 'lw-dev-tailnet';

const SKILL_PATH = `harness/skills/${SKILL_NAME}/SKILL.md`;

/** Where a skill verb prints, and the command name that its messages give. */
export interface SkillIo {
  command: string;
  out: (line: string) => void;
  err: (line: string) => void;
}

/**
 * The package copy of the skill for the source file `from`, two folders below the package root.
 * A published package carries `harness/` at its root. In the framework repo, `harness/` sits next
 * to `ts/`. When neither holds the file, the package path comes back, so the read error names it.
 */
export function packageSkillFile(from: string | URL = import.meta.url): string {
  const pkg = new URL('../../', from);
  const published = new URL(SKILL_PATH, pkg);
  const repo = new URL(`../${SKILL_PATH}`, pkg);
  return fileURLToPath(existsSync(published) || !existsSync(repo) ? published : repo);
}

/** The copy of the skill in the skills folder `folder`. */
export function skillCopyFile(folder: string): string {
  return join(folder, SKILL_NAME, 'SKILL.md');
}

/** The text of `file`, or null when it does not exist. */
async function textOrNull(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8');
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new LaunchwrightError('tunnel.skill.read', `Cannot read ${file}.`, { cause, context: { file } });
  }
}

async function packageText(source: string): Promise<string> {
  const text = await textOrNull(source);
  if (text === null) throw new LaunchwrightError('tunnel.skill.source', `The package skill ${source} is missing. Install @launchwrighthq/tunnel again.`, { context: { file: source } });
  return text;
}

/** Writes the package skill into `folder` and gives exit code 0. */
export async function installSkill(io: SkillIo, folder: string, source = packageSkillFile()): Promise<number> {
  const file = skillCopyFile(folder);
  await writeAtomic(file, await packageText(source));
  io.out(`wrote ${file}`);
  return 0;
}

/** Gives 0 when the copy in `folder` equals the package skill, else 1 with the path and the fix. */
export async function checkSkill(io: SkillIo, folder: string, source = packageSkillFile()): Promise<number> {
  const file = skillCopyFile(folder);
  const [expected, copy] = [await packageText(source), await textOrNull(file)];
  if (copy === expected) {
    io.out(`ok    ${file}`);
    return 0;
  }
  const what = copy === null ? 'is missing' : 'differs from the package skill';
  io.err(`fail  ${file} ${what}. Run ${io.command} skill install ${folder}`);
  return 1;
}
