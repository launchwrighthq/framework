// Config section `cli` of `launchwright.config.ts`. `commands` maps
// the words after `lw` to a command of one app: `{ 'acme svc': { app: 'reports', command: 'acme-svc' } }`.
import { z } from '@launchwrighthq/kernel';
import { CliError } from './registry.mts';

const WORDS = /^[a-z][a-z0-9-]*( [a-z][a-z0-9-]*)*$/;

const commandEntry = z.strictObject({
  app: z.string().min(1),
  // A list holds one word per item, so a word can hold a space.
  command: z.union([z.string().trim().min(1), z.tuple([z.string().min(1)], z.string())]),
  cwd: z.enum(['app', 'root']).optional(),
  keys: z.enum(['app', 'operator']).optional(),
  summary: z.string().min(1).optional(),
});

const cliSection = z.looseObject({
  commands: z.record(z.string(), commandEntry).default({}),
});

/** The values that a command gets under the shell: the env file of `lw --env` (`app`), or the operator env file (`operator`). */
export type CommandKeys = 'app' | 'operator';

/** One project command: `name` is the words after `lw`, `command` the program and its first arguments. */
export interface ConfigCommand {
  name: string;
  app: string;
  command: string | string[];
  /** The folder of the run: the app folder (default) or the project root. */
  cwd?: 'app' | 'root';
  keys?: CommandKeys;
  summary?: string;
}

/** The program and its first arguments: a string splits at spaces, a list keeps each word whole. */
export function commandProgram(cmd: Pick<ConfigCommand, 'command'>): string[] {
  return typeof cmd.command === 'string' ? cmd.command.split(/\s+/).filter((w) => w !== '') : cmd.command;
}

/**
 * The commands of config section `cli`, sorted by name. Throws CliError for a bad entry, and for
 * two names where one starts the other (`acme` and `acme svc`).
 */
export function parseCliSection(section: unknown): ConfigCommand[] {
  const result = cliSection.safeParse(section ?? {});
  if (!result.success) {
    const keys = result.error.issues.map((i) => `cli.${i.path.map(String).join('.')} ${i.message}`);
    throw new CliError(`launchwright.config.ts: ${keys.join('; ')}`, { cause: result.error, exitCode: 1 });
  }
  const commands = Object.entries(result.data.commands)
    .map(
      ([name, entry]): ConfigCommand => ({
        name,
        app: entry.app,
        command: entry.command,
        ...(entry.cwd ? { cwd: entry.cwd } : {}),
        ...(entry.keys ? { keys: entry.keys } : {}),
        ...(entry.summary ? { summary: entry.summary } : {}),
      }),
    )
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const a of commands) {
    if (!WORDS.test(a.name)) throw new CliError(`launchwright.config.ts: cli.commands "${a.name}" must be lower case words separated by one space`, { exitCode: 1 });
    const b = commands.find((c) => c.name.startsWith(`${a.name} `));
    if (b) throw new CliError(`launchwright.config.ts: cli.commands "${a.name}" and "${b.name}" overlap; lw cannot run both`, { exitCode: 1 });
  }
  return commands;
}
