import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { SHELLS, completionScript, type Shell } from '../complete.mts';
import type { CliContext, CommandSpec } from '../registry.mts';

/** Where `lw completion install` writes the script of each shell. */
export function installPath(shell: Shell, home: string): string {
  switch (shell) {
    case 'bash':
      return join(home, '.local', 'share', 'bash-completion', 'completions', 'lw');
    case 'zsh':
      return join(home, '.zfunc', '_lw');
    case 'fish':
      return join(home, '.config', 'fish', 'completions', 'lw.fish');
  }
}

const NEXT_STEP: Record<Shell, string> = {
  bash: 'bash-completion 2 loads it in a new shell',
  zsh: 'add "fpath=(~/.zfunc $fpath); autoload -Uz compinit; compinit" to ~/.zshrc before other completion setup',
  fish: 'fish loads it in a new shell',
};

function parseShell(value: string | undefined): Shell | null {
  return SHELLS.find((s) => s === value) ?? null;
}

function badShell(value: string | undefined): number {
  process.stderr.write(`unknown shell ${value ?? '(none)'}; use ${SHELLS.join(', ')}\n`);
  return 2;
}

const shellArg = {
  name: 'shell',
  summary: SHELLS.join(', '),
  required: true,
  choices: async () => [...SHELLS],
};

export function completionCommands(ctx: CliContext): CommandSpec[] {
  return [
    {
      name: 'completion print',
      summary: 'Print the shell completion script',
      args: [shellArg],
      async run([value]) {
        const shell = parseShell(value);
        if (shell === null) return badShell(value);
        process.stdout.write(completionScript(shell));
        return 0;
      },
    },
    {
      name: 'completion install',
      summary: 'Write the shell completion script where the shell loads it',
      args: [shellArg],
      async run([value]) {
        const shell = parseShell(value);
        if (shell === null) return badShell(value);
        const path = installPath(shell, ctx.home);
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, completionScript(shell));
        process.stdout.write(`wrote ${path}\n${NEXT_STEP[shell]}\n`);
        return 0;
      },
    },
  ];
}
