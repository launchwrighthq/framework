// `lw qa <sub>`: the `lw qa` command of the QA library. The library carries the device targets and
// the issue intake, so `lw qa device` and `lw qa intake` run with module qa alone. A config section
// `qa-device` or `qa-intake` would make the library load a package of that name, which no longer
// exists, so the command hides those sections and passes the two extensions itself. The framework
// adds `lw qa ssr` through its own extension `qa-ssr`.
import { qaCommand as libraryCommand, type QaCommandOptions, type QaExtension } from '@launchwrighthq/qa-engine';
import { qaExtension as deviceExtension } from '@launchwrighthq/qa-engine/device';
import { qaExtension as intakeExtension } from '@launchwrighthq/qa-engine/intake';
import { preferGramJs } from '../intake/services/gramjs.mts';
import { qaSsrExtension } from '../ssr/index.mts';

/** The extensions that `lw qa` always has: `qa-device` and `qa-intake` of the QA library, and `qa-ssr`. */
export const BUILT_IN_EXTENSIONS: readonly QaExtension[] = [deviceExtension, intakeExtension, qaSsrExtension];

const BUILT_IN_SECTIONS = new Set(BUILT_IN_EXTENSIONS.map((e) => e.name));

/** The config sections without the names of the built-in extensions, such as `qa-device`, which an older project still names. */
export function engineSections(config: Record<string, unknown> = {}): Record<string, unknown> {
  return Object.fromEntries(Object.entries(config).filter(([name]) => !BUILT_IN_SECTIONS.has(name)));
}

export const qaCommand = {
  name: 'qa',
  summary: libraryCommand.summary,
  async run(args: string[], opts: QaCommandOptions): Promise<number> {
    const undo = preferGramJs();
    try {
      return await libraryCommand.run(args, { ...opts, config: engineSections(opts.config), extensions: BUILT_IN_EXTENSIONS });
    } finally {
      undo();
    }
  },
};

export default qaCommand;
