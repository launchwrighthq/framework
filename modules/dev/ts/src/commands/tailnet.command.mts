// `lw dev tailnet <verb>`: the verbs of the tunnel package with the instances of the project config.
import { UsageError } from '@launchwrighthq/kernel/args';
import { type Tailnet, type TailnetDeps, type TailnetVerbs, tailnetVerbs } from '@launchwrighthq/tunnel';
import { type ContextFactory, type DevCommandSpec, guarded } from '../services/command.mts';
import type { DevContext } from '../services/context.mts';
import { DEV_TAILNET, projectScope } from '../services/tailnet.mts';
import { systemTailnet } from '../services/tailnet-host.mts';

/** Builds the outside effects of a verb when it runs. Tests give their own. */
export type TailnetDepsFactory = (c: DevContext) => TailnetDeps;

/** Runs one verb in the project. A wrong command line prints its message and exits 2, before any change. */
function verb(ctx: ContextFactory, deps: TailnetDepsFactory, name: string, fn: (t: Tailnet) => Promise<number>): Promise<number> {
  const command = `dev tailnet ${name}`;
  return guarded(ctx, command, async (c) => {
    try {
      return await fn({ ...deps(c), ...(await projectScope(c, name)), out: c.out, err: c.err });
    } catch (error) {
      if (!(error instanceof UsageError)) throw error;
      c.err(`lw ${command}: ${error.message}`);
      return 2;
    }
  });
}

/** One instance name, or a `UsageError` for none or more than one. */
function oneName(args: string[], usage: string): string {
  if (args.length !== 1) throw new UsageError(`usage: ${DEV_TAILNET} ${usage}`);
  return args[0]!;
}

/** The commands `lw dev tailnet setup|add|remove|status|doctor|local|lan|policy`. `verbs` is the implementation of the tunnel package; tests give a recording one. */
export function tailnetCommands(ctx: ContextFactory, deps: TailnetDepsFactory = systemTailnet, verbs: TailnetVerbs = tailnetVerbs): DevCommandSpec[] {
  const state = { name: 'state', summary: 'on or off', required: true };
  return [
    {
      name: 'dev tailnet setup',
      summary: 'Set the dev tailnet up on this machine: the checks, the machine file tailnet.toml, the tailnet policy, then add for the project',
      options: [
        { flags: '--local', summary: 'also turn local access on' },
        { flags: '--retarget', summary: 'move the tailnet of the machine file to the tailnet of the instances' },
      ],
      run: (_args, opts) => verb(ctx, deps, 'setup', (t) => verbs.setup(t, { local: opts.local === true ? 'on' : 'keep', tailnet: opts.retarget === true ? 'retarget' : 'keep' })),
    },
    {
      name: 'dev tailnet add',
      summary: 'Join dev tailnet instances and print the DNS name of each (default: each tunnelInstance of the project config)',
      args: [{ name: 'instances', summary: 'instance names', variadic: true }],
      run: (args) => verb(ctx, deps, 'add', (t) => verbs.add(t, args)),
    },
    {
      name: 'dev tailnet remove',
      summary: 'Log the node of a dev tailnet instance out and delete its state folder',
      args: [{ name: 'instance', summary: 'the instance name', required: true }],
      run: (args) => verb(ctx, deps, 'remove', (t) => verbs.remove(t, oneName(args, 'remove <instance>'))),
    },
    {
      name: 'dev tailnet status',
      summary: 'Print the machine keys, local access, LAN access and each dev tailnet instance',
      args: [{ name: 'instance', summary: 'only this instance' }],
      options: [{ flags: '--json', summary: 'the same data as JSON' }],
      run: (args, opts) => verb(ctx, deps, 'status', (t) => verbs.status(t, args.length === 0 ? undefined : oneName(args, 'status [instance] [--json]'), opts.json === true ? 'json' : 'text')),
    },
    {
      name: 'dev tailnet doctor',
      summary: 'Check the platform, the tailscale binaries, the machine file and the instances of the project, and name each fix',
      run: () => verb(ctx, deps, 'doctor', (t) => verbs.doctor(t)),
    },
    {
      name: 'dev tailnet local',
      summary: 'Turn local access on or off: this machine opens the address of each instance in its own browser',
      args: [state],
      run: (args) => verb(ctx, deps, 'local', (t) => verbs.local(t, oneName(args, 'local on|off'))),
    },
    {
      name: 'dev tailnet lan',
      summary: 'Turn LAN access on for listed devices of the network (lan on <address> <allow...>), or off',
      args: [state, { name: 'values', summary: 'with on: the LAN address of this machine, then each allowed IPv4 address or CIDR', variadic: true }],
      run: (args) => verb(ctx, deps, 'lan', (t) => verbs.lan(t, args[0], args.slice(1))),
    },
    {
      name: 'dev tailnet policy',
      summary: 'Print the dev policy and its difference to the live policy; --apply writes it when the live policy holds only dev items',
      options: [
        { flags: '--apply', summary: 'write the dev policy into a live policy that holds only dev items' },
        { flags: '--json', summary: 'the policy, the difference and the verdict as JSON' },
      ],
      run: (_args, opts) => verb(ctx, deps, 'policy', (t) => verbs.policy(t, { apply: opts.apply === true, format: opts.json === true ? 'json' : 'text' })),
    },
  ];
}
