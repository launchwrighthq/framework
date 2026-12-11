// `lw dev --dry-run`: one line per item of the run, in start order, with its source. No value.
import type { SurfaceConfig } from '../config.mts';
import type { ComposeService } from './compose.mts';
import type { DevContext } from './context.mts';
import type { DevOptions } from './dev.mts';
import { fleetLine } from './fleet.mts';
import { readHostFacts, watchPolling } from './host.mts';
import { laneWarning, unconsumedLanes } from './lanes.mts';
import type { Prepared } from './prepare.mts';
import { tunnelChoices } from './run-tunnels.mts';
import type { DriverChoice } from './tunnel-driver.mts';

/** Where a surface comes from: `app <app>`, `module <module>` or `dev.surfaces.<name>`. */
function surfaceSource(p: Prepared, name: string): string {
  const target = p.targets[name];
  if (target !== undefined) return `app ${target.app.name}`;
  const proc = p.processes[name];
  return proc === undefined ? `dev.surfaces.${name}` : `module ${proc.module}`;
}

function serviceLine(s: ComposeService): string {
  const ports = s.keys === undefined ? `port ${s.port}` : s.keys.ports.length === 0 ? 'no port' : `ports ${s.keys.ports.map((x) => `${x.name}=${x.container}`).join(' ')}`;
  return `service ${s.name} (${s.source}, ${ports}, image ${s.image})`;
}

function tunnelText(s: SurfaceConfig): string {
  return `tunnel ${s.tunnel}${s.tunnelDriver && s.tunnel !== 'never' ? ` via ${s.tunnelDriver}` : ''}`;
}

// The tunnel of a surface with the driver that the run resolves for it, and its dev tailnet instance.
function tunnelLine(name: string, s: SurfaceConfig, choice: DriverChoice | undefined): string {
  const via = choice === undefined ? '' : ` via ${choice.driver}${choice.instance === undefined ? '' : `, instance ${choice.instance}`}`;
  return `tunnel ${name} (tunnel ${s.tunnel}${via})`;
}

function surfaceLine(p: Prepared, name: string, port: number | undefined): string {
  const s = p.dev.surfaces[name]!;
  const target = p.targets[name];
  const slice = target ? `${target.app.name}.${target.process}` : s.envSlice;
  const copy = p.replicas[name];
  const parts = [surfaceSource(p, name), ...(port === undefined ? [] : [`port ${port}`]), ...(copy === undefined ? [] : [`copy ${copy}`]), tunnelText(s), ...(s.webhook ? ['webhook'] : []), ...(slice ? [`env slice ${slice}`] : []), ...(s.cwd === '.' ? [] : [`cwd ${s.cwd}`])];
  return `surface ${name} (${parts.join(', ')}): ${s.cmd}`;
}

/**
 * Prints the items of the run: the project and git config, the services, the database step, the
 * commands of `dev.before`, the tunnels, the surfaces and the fleet mode. A queue lane with no
 * consumer gives one warning on stderr.
 */
export function plan(ctx: DevContext, p: Prepared, opts: DevOptions): void {
  ctx.out(`project ${p.project} (${ctx.root}), env ${p.env}, env file ${p.envFile}`);
  for (const [key, value] of Object.entries(p.dev.git)) ctx.out(`git config ${key} ${value}`);
  if (watchPolling(p.dev.watch.polling, ctx.root, ctx.host ?? readHostFacts()).polling) ctx.out('file watchers poll');
  if (p.remoteDb) ctx.out(`database shared (${p.dev.remoteDbKey}): no migration, no database creation`);
  if (p.picked.length === 0) ctx.out('services none');
  for (const s of p.picked) ctx.out(serviceLine(s));
  if (typeof p.config.db === 'object' && p.config.db !== null) {
    const apply = !p.remoteDb && p.picked.some((s) => s.kind === 'postgres' && s.migrate);
    ctx.out(`database migrations ${apply ? 'apply' : 'check'}`);
  }
  for (const b of p.dev.before) ctx.out(`before ${b.name}: ${b.cmd} (cwd ${b.cwd}${b.env ? `, env slice ${b.env}` : ''})`);
  const portOf = (name: string): number | undefined => opts.ports?.[name] ?? p.dev.surfaces[name]!.port;
  const choices = tunnelChoices(p, opts);
  for (const name of p.names.filter((n) => p.dev.surfaces[n]!.tunnel !== 'never')) ctx.out(tunnelLine(name, p.dev.surfaces[name]!, choices[name]));
  for (const name of p.names) ctx.out(surfaceLine(p, name, portOf(name)));
  ctx.out(fleetLine(p.fleet));
  for (const lane of unconsumedLanes(p.config, p.names, p)) ctx.err(laneWarning(lane));
}
