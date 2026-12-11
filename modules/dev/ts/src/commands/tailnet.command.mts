// `lw dev tailnet <verb>`: the dev tailnet of this machine. Each handler parses, calls a service and prints.
import { UsageError } from '@launchwrighthq/kernel/args';
import { type ContextFactory, type DevCommandSpec, guarded } from '../services/command.mts';
import type { DevContext } from '../services/context.mts';
import type { Tailnet, TailnetDeps } from '../services/tailnet.mts';
import { lanVerb, localVerb } from '../services/tailnet-access.mts';
import { doctorVerb } from '../services/tailnet-doctor.mts';
import { addVerb, removeVerb, statusVerb } from '../services/tailnet-instances.mts';
import { systemTailnet } from '../services/tailnet-runners.mts';
import { setupVerb } from '../services/tailnet-setup.mts';

/** Builds the outside effects of a verb when it runs. Tests give their own. */
export type TailnetDepsFactory = (c: DevContext) => TailnetDeps;

/** Runs one verb. A wrong command line prints its message and exits 2, before any change. */
function verb(ctx: ContextFactory, deps: TailnetDepsFactory, name: string, fn: (t: Tailnet) => Promise<number>): Promise<number> {
  const command = `dev tailnet ${name}`;
  return guarded(ctx, command, async (c) => {
    try {
      return await fn({ c, ...deps(c) });
    } catch (error) {
      if (!(error instanceof UsageError)) throw error;
      c.err(`lw ${command}: ${error.message}`);
      return 2;
    }
  });
}

/** One instance name, or a `UsageError` for none or more than one. */
function oneName(args: string[], usage: string): string {
  if (args.length !== 1) throw new UsageError(`usage: lw dev tailnet ${usage}`);
  return args[0]!;
}

/** The commands `lw dev tailnet setup|add|remove|status|doctor|local|lan`. */
export function tailnetCommands(ctx: ContextFactory, deps: TailnetDepsFactory = systemTailnet): DevCommandSpec[] {
  const state = { name: 'state', summary: 'on or off', required: true };
  return [
    {
      name: 'dev tailnet setup',
      summary: 'Set the dev tailnet up on this machine: the checks, the machine file tailnet.toml, the tailnet policy, then add for the project',
      options: [{ flags: '--local', summary: 'also turn local access on' }],
      run: (_args, opts) => verb(ctx, deps, 'setup', (t) => setupVerb(t, { local: opts.local === true ? 'on' : 'keep' })),
    },
    {
      name: 'dev tailnet add',
      summary: 'Join dev tailnet instances and print the DNS name of each (default: each tunnelInstance of the project config)',
      args: [{ name: 'instances', summary: 'instance names', variadic: true }],
      run: (args) => verb(ctx, deps, 'add', (t) => addVerb(t, args)),
    },
    {
      name: 'dev tailnet remove',
      summary: 'Log the node of a dev tailnet instance out and delete its state folder',
      args: [{ name: 'instance', summary: 'the instance name', required: true }],
      run: (args) => verb(ctx, deps, 'remove', (t) => removeVerb(t, oneName(args, 'remove <instance>'))),
    },
    {
      name: 'dev tailnet status',
      summary: 'Print the machine keys, local access, LAN access and each dev tailnet instance',
      args: [{ name: 'instance', summary: 'only this instance' }],
      options: [{ flags: '--json', summary: 'the same data as JSON' }],
      run: (args, opts) => verb(ctx, deps, 'status', (t) => statusVerb(t, args.length === 0 ? undefined : oneName(args, 'status [instance] [--json]'), opts.json === true ? 'json' : 'text')),
    },
    {
      name: 'dev tailnet doctor',
      summary: 'Check the platform, the tailscale binaries, the machine file and the instances of the project, and name each fix',
      run: () => verb(ctx, deps, 'doctor', doctorVerb),
    },
    {
      name: 'dev tailnet local',
      summary: 'Turn local access on or off: this machine opens the address of each instance in its own browser',
      args: [state],
      run: (args) => verb(ctx, deps, 'local', (t) => localVerb(t, oneName(args, 'local on|off'))),
    },
    {
      name: 'dev tailnet lan',
      summary: 'Turn LAN access on for listed devices of the network (lan on <address> <allow...>), or off',
      args: [state, { name: 'values', summary: 'with on: the LAN address of this machine, then each allowed IPv4 address or CIDR', variadic: true }],
      run: (args) => verb(ctx, deps, 'lan', (t) => lanVerb(t, args[0], args.slice(1))),
    },
  ];
}
