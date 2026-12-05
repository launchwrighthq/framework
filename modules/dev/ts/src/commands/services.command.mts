// `lw dev services up|down|status|logs [services]`: local Postgres, Redis, RabbitMQ and MinIO through Compose.
import { composeRunner, pickServices, Services } from '../services/compose.mts';
import { type ContextFactory, type DevCommandSpec, guarded, type Placement, placed, UNDER_DEV } from '../services/command.mts';
import type { DevContext } from '../services/context.mts';
import { PortRegistry, portsFile } from '../services/ports.mts';
import { parseDevConfig, projectConfig, projectName } from '../services/project.mts';

/** The local services of the project of `c`. */
export async function servicesOf(c: DevContext): Promise<Services> {
  const config = await projectConfig(c);
  const dev = parseDevConfig(config);
  const ports = new PortRegistry(portsFile(c.configDir), c.isPortFree ? { isFree: c.isPortFree } : {});
  return new Services(c, projectName(dev, c), pickServices(config, dev), c.compose ?? composeRunner(dev.limits.composeTimeoutMs), ports);
}

const servicesArg = [{ name: 'services', summary: 'compose service names (default: all of this project)', variadic: true }];

export function servicesCommands(ctx: ContextFactory, at: Placement = UNDER_DEV): DevCommandSpec[] {
  return [
    placed(at, {
      name: 'services up',
      summary: 'Write .lw/compose.yml and start the local services; waits for their health checks',
      args: servicesArg,
      run: (args) =>
        guarded(ctx, `${at.prefix}services up`, async (c) => {
          const s = await servicesOf(c);
          if (s.services.length === 0) {
            c.err(`lw ${at.prefix}services up: this project has no local services (dev.services, or a db, redis or rabbitmq driver)`);
            return 0;
          }
          await s.up(args);
          c.out(`services up: ${s.select(args).map((x) => `${x.name} on 127.0.0.1:${x.port}`).join(', ')}`);
          return 0;
        }),
    }),
    placed(at, {
      name: 'services down',
      summary: 'Stop and remove the local services; their volumes stay',
      args: servicesArg,
      run: (args) =>
        guarded(ctx, `${at.prefix}services down`, async (c) => {
          await (await servicesOf(c)).down(args);
          return 0;
        }),
    }),
    placed(at, {
      name: 'services status',
      summary: 'Show the state of the local services',
      args: servicesArg,
      run: (args) =>
        guarded(ctx, `${at.prefix}services status`, async (c) => {
          const text = await (await servicesOf(c)).status(args);
          for (const line of text.replace(/\n$/, '').split('\n')) c.out(line);
          return 0;
        }),
    }),
    placed(at, {
      name: 'services logs',
      summary: 'Print the last 200 log lines of the local services',
      args: servicesArg,
      options: [{ flags: '-f, --follow', summary: 'keep printing new lines' }],
      run: (args, opts) =>
        guarded(ctx, `${at.prefix}services logs`, async (c) => {
          await (await servicesOf(c)).logs(args, opts.follow === true);
          return 0;
        }),
    }),
  ];
}
