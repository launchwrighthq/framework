// `lw-tailnet skill install|check <folder>`: the dev tailnet skill of this package in the skills
// folder of any project. A relative folder is relative to the working folder.
import { resolve } from 'node:path';
import { UsageError } from '@launchwrighthq/kernel/args';
import { checkSkill, installSkill } from '../services/tailnet-skill.mts';
import type { TailnetCommand } from './lw-tailnet.mts';

const USAGE = 'install|check <folder>';

export const skillCommand: TailnetCommand = {
  usage: USAGE,
  summary: 'Write the lw-dev-tailnet skill of this package into a skills folder, or check that the copy there equals it',
  run: (t, a) => {
    const [action, folder, ...rest] = a.positionals;
    if (folder === undefined || rest.length > 0 || (action !== 'install' && action !== 'check')) {
      throw new UsageError(`usage: ${t.command} skill ${USAGE}`);
    }
    return (action === 'install' ? installSkill : checkSkill)(t, resolve(folder));
  },
};
