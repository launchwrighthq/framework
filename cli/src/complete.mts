import { RootCommand } from '@bomb.sh/tab';
import { CliError, type CommandSpec } from './registry.mts';

export const SHELLS = ['bash', 'zsh', 'fish'] as const;
export type Shell = (typeof SHELLS)[number];

/** The name of the hidden command that the shell scripts call. */
export const COMPLETE_COMMAND = '__complete';

/** Runs `fn` and returns what it printed with `console.log`. `@bomb.sh/tab` prints that way. */
function captureLog(fn: () => void): string {
  const lines: string[] = [];
  const original = console.log;
  console.log = (...parts: unknown[]) => {
    lines.push(parts.map(String).join(' '));
  };
  try {
    fn();
  } finally {
    console.log = original;
  }
  return lines.map((line) => `${line}\n`).join('');
}

function parseFlags(flags: string): { long: string | undefined; short: string | undefined; takesValue: boolean } {
  return {
    long: /--([\w-]+)/.exec(flags)?.[1],
    short: /(?:^|[\s,])-(\w)\b/.exec(flags)?.[1],
    takesValue: /[<[]/.test(flags),
  };
}

/** Builds the completion tree from the command specs. Choice lists resolve before the tree is built. */
export async function completionTree(specs: CommandSpec[]): Promise<RootCommand> {
  const root = new RootCommand();
  root.option('help', 'show help', 'h');
  root.option('version', 'show the version', 'V');
  for (const spec of specs) {
    const words = spec.name.split(' ').filter((w) => w !== '');
    for (let i = 1; i < words.length; i += 1) {
      const group = words.slice(0, i).join(' ');
      if (!root.commands.has(group)) root.command(group, `${group} commands`);
    }
    const command = root.command(words.join(' '), spec.summary);
    for (const option of spec.options ?? []) {
      const { long, short, takesValue } = parseFlags(option.flags);
      if (long === undefined) continue;
      if (!takesValue) {
        if (short === undefined) command.option(long, option.summary);
        else command.option(long, option.summary, short);
        continue;
      }
      const values = option.choices ? await option.choices() : [];
      command.option(long, option.summary, (add) => values.forEach((v) => add(v, '')), short);
    }
    for (const arg of spec.args ?? []) {
      const values = arg.choices ? await arg.choices() : [];
      command.argument(arg.name, (add) => values.forEach((v) => add(v, '')), arg.variadic ?? false);
    }
  }
  return root;
}

/**
 * Answers one completion request. `words` are the words after `lw`; the last one is the word
 * under the cursor (empty after a space). Returns `value\tdescription` lines and a `:directive` line.
 */
export async function complete(specs: CommandSpec[], words: string[]): Promise<string> {
  const root = await completionTree(specs);
  return captureLog(() => root.parse([...words]));
}

/** The completion script for `shell`. It calls `lw __complete -- <words>`. */
export function completionScript(shell: Shell, name = 'lw'): string {
  const raw = captureLog(() => new RootCommand().setup(name, name, shell));
  const from = `${name} complete -- `;
  if (!raw.includes(from)) {
    throw new CliError(`@bomb.sh/tab ${shell} script no longer calls "${from.trim()}"; update completionScript`);
  }
  return raw.replaceAll(from, `${name} ${COMPLETE_COMMAND} -- `);
}
