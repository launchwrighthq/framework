// `lw version` and `lw release`: the commands of the `release` module, which `lw` carries itself,
// so every project has them. `lw check` runs the version check.
import { releaseCommand, versionCommand } from '@launchwrighthq/release';
import { loadProject } from '../loader.mts';
import { PROJECT_MARKER, findProjectRoot, notFoundMessage } from '../project.mts';
import type { CliContext, CommandSpec } from '../registry.mts';

function line(stream: NodeJS.WriteStream): (text: string) => void {
  return (text) => stream.write(`${text}\n`);
}

function root(ctx: CliContext): string | null {
  const found = findProjectRoot(ctx.cwd);
  if (found === null) process.stderr.write(`${notFoundMessage(PROJECT_MARKER, ctx.cwd)}\n`);
  return found;
}

/** The release module commands: `lw version` reads no config, `lw release` reads section `release`. */
export function releaseModuleCommands(ctx: CliContext): CommandSpec[] {
  const args = [{ name: 'args', summary: 'arguments and options of the command', variadic: true }];
  return [
    {
      name: versionCommand.name,
      summary: versionCommand.summary,
      args,
      passthrough: true,
      async run(words) {
        const cwd = root(ctx);
        if (cwd === null) return 2;
        return versionCommand.run(words, { cwd, out: line(process.stdout), err: line(process.stderr) });
      },
    },
    {
      name: releaseCommand.name,
      summary: releaseCommand.summary,
      args,
      passthrough: true,
      async run(words) {
        const cwd = root(ctx);
        if (cwd === null) return 2;
        const project = await loadProject(cwd);
        return releaseCommand.run(words, { cwd, out: line(process.stdout), err: line(process.stderr), config: project.sections });
      },
    },
  ];
}
