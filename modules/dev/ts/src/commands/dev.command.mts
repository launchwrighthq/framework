// `lw dev [surfaces]`: run the app processes and the surfaces of this checkout under the supervisor.
import { type ContextFactory, type DevCommandSpec, guarded, names } from '../services/command.mts';
import type { DevContext } from '../services/context.mts';
import { parsePorts, runDev } from '../services/dev.mts';
import { envName } from '../services/envfiles.mts';
import { FLEET_MODES, parseFleet, parseRent } from '../services/fleet-mode.mts';
import { configSurfaces } from '../services/prepare.mts';
import { parseDevConfig, projectConfig } from '../services/project.mts';
import { parseScale } from '../services/replicas.mts';
import { requestRestart } from '../services/restart.mts';

/**
 * Warns about each surface, app or group named like a subcommand of `lw dev`. The subcommand
 * wins, so `lw dev <name>` never starts it, and `lw dev --only <name>` does.
 */
async function warnShadowed(c: DevContext, subcommands: string[]): Promise<void> {
  if (subcommands.length === 0) return;
  const config = await projectConfig(c);
  const dev = parseDevConfig(config);
  const { surfaces, groups } = await configSurfaces(c, config, dev);
  const taken = new Set([...Object.keys(surfaces), ...Object.keys(groups), ...Object.keys(dev.groups)]);
  for (const word of subcommands.filter((w) => taken.has(w))) {
    c.err(`lw dev: ${word} is a surface, app or group and a subcommand; lw dev ${word} runs the subcommand, lw dev --only ${word} starts the surface`);
  }
}

/** `lw dev`. `subcommands` are the words of `lw dev <subcommand>`, which win over a surface name. */
export function devCommand(ctx: ContextFactory, subcommands: string[] = []): DevCommandSpec {
  return {
    name: 'dev',
    summary: 'Run the app processes and surfaces of this checkout: services, migration gate, ports, tunnels, restart with backoff',
    args: [{ name: 'surfaces', summary: 'run only these surfaces, apps or groups (default: dev.defaults, else every surface that is not optional)', variadic: true }],
    options: [
      { flags: '--only <names>', summary: 'run only these apps, app processes <app>.<process> or groups (comma separated)' },
      { flags: '-e, --env <name>', summary: 'env name: the env file envFiles.named with {name}' },
      { flags: '--with <surfaces>', summary: 'add these optional surfaces or groups (comma separated)' },
      { flags: '--without <surfaces>', summary: 'leave these surfaces or groups out (comma separated)' },
      { flags: '--replace', summary: "stop this checkout's earlier run of the same env first" },
      { flags: '--no-services', summary: 'do not start the local services' },
      { flags: '--tunnel <driver>', summary: 'tunnel driver (cloudflared, ngrok, tailscale) of each consumer that names no driver and no instance, or none' },
      { flags: '--port <list>', summary: 'fixed ports, as api=8081,web=5174; a fixed port is strict' },
      { flags: '--strict-ports', summary: 'fail when a preferred port is taken' },
      { flags: '--scale <list>', summary: 'copies of a surface, app or module for this run, as api.worker=3 (1 to 16); wins over count, each copy gets LW_REPLICA' },
      { flags: '--fleet <mode>', summary: `GPU fleet mode: ${FLEET_MODES.join(', ')} (default serve with a module that has a fleet hook, else off)` },
      { flags: '--rent <list>', summary: 'rent hosts of these pools, as speech=1,chat=2 (1 to 100 each); implies --fleet rent' },
      { flags: '--dry-run', summary: 'print what would start and start nothing' },
      { flags: '--plan', summary: 'the same as --dry-run: each item of the run, with the driver and the instance of each tunnel' },
    ],
    run: (args, opts) =>
      guarded(ctx, 'dev', async (c) => {
        await warnShadowed(c, subcommands);
        return runDev(c, {
          surfaces: args,
          only: names(opts.only),
          with: names(opts.with),
          without: names(opts.without),
          ...(typeof opts.env === 'string' ? { env: opts.env } : {}),
          ...(typeof opts.tunnel === 'string' ? { tunnel: opts.tunnel } : {}),
          replace: opts.replace === true,
          services: opts.services !== false,
          ports: parsePorts(typeof opts.port === 'string' ? opts.port : undefined),
          strictPorts: opts.strictPorts === true,
          scale: parseScale(typeof opts.scale === 'string' ? opts.scale : undefined),
          ...(typeof opts.fleet === 'string' ? { fleet: parseFleet(opts.fleet) } : {}),
          rent: parseRent(typeof opts.rent === 'string' ? opts.rent : undefined),
          dryRun: opts.dryRun === true || opts.plan === true,
        });
      }),
  };
}

/** `lw dev restart <surfaces...>`: restart surfaces of the running `lw dev` of this checkout. */
export function restartCommand(ctx: ContextFactory): DevCommandSpec {
  return {
    name: 'dev restart',
    summary: 'Restart surfaces of the running lw dev of this checkout: SIGTERM, SIGKILL after stopTimeoutMs, then start',
    args: [{ name: 'surfaces', summary: 'surfaces or apps to restart', required: true, variadic: true }],
    options: [{ flags: '-e, --env <name>', summary: 'the run of this env (default: dev.defaults.env, else local)' }],
    run: (args, opts) =>
      guarded(ctx, 'dev restart', async (c) => {
        const env = typeof opts.env === 'string' ? opts.env : parseDevConfig(await projectConfig(c)).defaults.env;
        const done = await requestRestart(c, args, envName(env));
        c.out(`restarted ${done.join(', ')}`);
        return 0;
      }),
  };
}
