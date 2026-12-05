// Config section `cli` of `launchwright.config.ts`. `commands` maps
// the words after `lw` to a command of one app: `{ 'acme svc': { app: 'reports', command: 'acme-svc' } }`.
import { z } from '@launchwrighthq/kernel';
import { CliError } from './registry.mts';

const WORDS = /^[a-z][a-z0-9-]*( [a-z][a-z0-9-]*)*$/;

const commandEntry = z.strictObject({
  app: z.string().min(1),
  command: z.string().trim().min(1),
  summary: z.string().min(1).optional(),
});

const cliSection = z.looseObject({
  commands: z.record(z.string(), commandEntry).default({}),
});

/** One project command: `name` is the words after `lw`, `command` the program and its first arguments. */
export interface ConfigCommand {
  name: string;
  app: string;
  command: string;
  summary?: string;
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
    .map(([name, entry]) => ({ name, app: entry.app, command: entry.command, ...(entry.summary ? { summary: entry.summary } : {}) }))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const a of commands) {
    if (!WORDS.test(a.name)) throw new CliError(`launchwright.config.ts: cli.commands "${a.name}" must be lower case words separated by one space`, { exitCode: 1 });
    const b = commands.find((c) => c.name.startsWith(`${a.name} `));
    if (b) throw new CliError(`launchwright.config.ts: cli.commands "${a.name}" and "${b.name}" overlap; lw cannot run both`, { exitCode: 1 });
  }
  return commands;
}
