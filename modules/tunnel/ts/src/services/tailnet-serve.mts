// `serve`: one local port on the HTTPS name of a dev tailnet instance, until the caller stops it.
// The `tailscale` driver does the daemon lifecycle and the handler checks.
import { pathKind } from '@launchwrighthq/kernel/fs';
import { TailscaleTunnelDriver } from '../drivers/tunnel/tailscale.mts';
import { instanceRef, missingInstance } from './instance.mts';
import { driverSettings, type Tailnet } from './tailnet.mts';
import { toolHost } from './tailnet-host.mts';
import { readMachine, tailnetPlace } from './tailnet-machine.mts';

const DRIVER = 'tailscale';

export interface ServeOptions {
  instance: string;
  port: number;
  /** Aborts on the stop request, such as SIGTERM or SIGINT of the command. */
  signal: AbortSignal;
}

/** The driver of the instances of the machine: the driver settings of `t` with the machine keys `pipePrefix` and `tailnet`. */
async function machineDriver(t: Tailnet, instance: string): Promise<TailscaleTunnelDriver> {
  const machine = await readMachine(t.host, t.readText);
  const settings = driverSettings(t.driver, machine.config.pipePrefix);
  const ref = instanceRef(tailnetPlace(t.host, machine.config, settings.tailnetDir), instance, DRIVER);
  // The driver makes the same check, but its fix names the command of a project.
  if (t.host.platform !== 'win32' && (await pathKind(ref.stateDir)) !== 'dir') throw missingInstance(DRIVER, ref, t.command);
  const tailnet = machine.config.tailnet;
  return new TailscaleTunnelDriver({ ...settings, ...(tailnet === undefined ? {} : { tailnet }) }, { host: toolHost(t.host) });
}

/**
 * Serves `port` on HTTPS port 443 of the instance and prints the URL. It starts the tailscaled of
 * the instance when none answers. At the stop request it turns the handler off, stops a daemon
 * that it started, and gives 0. A daemon that it started and that exits by itself gives 1.
 */
export async function serveVerb(t: Tailnet, o: ServeOptions): Promise<number> {
  const stopped = new Promise<'stop'>((resolve) => {
    if (o.signal.aborted) resolve('stop');
    else o.signal.addEventListener('abort', () => resolve('stop'), { once: true });
  });
  const driver = await machineDriver(t, o.instance);
  const tunnel = await driver.open(o.port, { instance: o.instance, name: o.instance });
  t.out(tunnel.url);
  const end = await Promise.race([stopped, tunnel.closed.then(() => 'exit' as const)]);
  if (end === 'exit') t.err(`${t.command} serve: the tailscaled of instance ${o.instance} (pid ${tunnel.pid}) exited.`);
  await tunnel.close();
  return end === 'exit' ? 1 : 0;
}
