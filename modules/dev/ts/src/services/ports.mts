// The machine-wide port registry (`~/.config/launchwright/ports.json`). A port is free only when
// this process can bind it: no `ss | grep` pipeline.
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { privateDir, readJson, withFileLock, writeAtomic } from './files.mts';
import { type ProcessHost, processStart, sameProcess } from './process.mts';

/** True when this process can listen on `port` on every interface and on 127.0.0.1. */
export async function isPortFree(port: number): Promise<boolean> {
  return (await canListen(port)) && (await canListen(port, '127.0.0.1'));
}

function canListen(port: number, host?: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', (cause: NodeJS.ErrnoException) => {
      if (cause.code === 'EADDRINUSE' || cause.code === 'EACCES') resolve(false);
      else if (cause.code === 'EAFNOSUPPORT' || cause.code === 'EADDRNOTAVAIL') resolve(true);
      else reject(new LaunchwrightError('dev.port.check', `Cannot check port ${port}.`, { cause }));
    });
    server.listen({ port, ...(host ? { host } : {}), exclusive: true }, () => {
      server.close(() => resolve(true));
    });
  });
}

/**
 * One port in the registry.
 * - `owner`: `<git common dir>#<checkout>#<surface>` for a surface, `<git common dir>#service#<name>` for a service.
 * - `pid`, `start`: the run that holds the port. A lease whose run ended stays as a hint, so the
 *   same surface gets the same port next time. A service lease has pid 0 and holds its port until `lw services down`.
 */
export interface PortLease {
  port: number;
  owner: string;
  kind: 'surface' | 'service';
  pid: number;
  start: number | null;
  updatedAt: string;
}

interface PortsFile {
  version: 1;
  leases: PortLease[];
}

export interface PortRequest {
  owner: string;
  /** The preferred port. */
  port: number;
  /** Only `port`: fail when it is not free. */
  strict?: boolean;
  /** A service port with no lease yet must pass the bind check, as a surface port does. */
  probe?: boolean;
}

export interface PortRegistryOptions {
  /** The bind check. Tests replace it. */
  isFree?: (port: number) => Promise<boolean>;
  /** The number of ports to scan from the preferred port. Default 64. */
  scan?: number;
  /** The run that holds the claimed ports. Default: this process. */
  holder?: { pid: number; start: number | null };
  /** The time source of `updatedAt`. Default: `systemClock`. */
  clock?: Clock;
  /** The budget of one `ps` call where `/proc` is missing (`dev.limits.psTimeoutMs`). Default: its default. */
  psTimeoutMs?: number;
  /** Where the start times of this process and of a lease holder come from. Default: `processHost()`. */
  host?: ProcessHost | undefined;
}

/** The registry file and its lock in `configDir`. */
export function portsFile(configDir: string): string {
  return join(configDir, 'ports.json');
}

export class PortRegistry {
  private readonly isFree: (port: number) => Promise<boolean>;
  private readonly scan: number;
  private readonly holder: { pid: number; start: number | null };
  private readonly clock: Clock;
  private readonly psTimeoutMs: number | undefined;
  private readonly host: ProcessHost | undefined;

  constructor(
    readonly file: string,
    opts: PortRegistryOptions = {},
  ) {
    this.isFree = opts.isFree ?? isPortFree;
    this.scan = opts.scan ?? 64;
    this.psTimeoutMs = opts.psTimeoutMs;
    this.host = opts.host;
    this.holder = opts.holder ?? { pid: process.pid, start: processStart(process.pid, opts.psTimeoutMs, opts.host) };
    this.clock = opts.clock ?? systemClock;
  }

  private async update<T>(fn: (data: PortsFile) => Promise<T>): Promise<T> {
    await privateDir(dirname(this.file));
    return withFileLock(`${this.file}.lock`, async () => {
      const data = await readJson<PortsFile>(this.file, { version: 1, leases: [] });
      const result = await fn(data);
      await writeAtomic(this.file, `${JSON.stringify(data, null, 2)}\n`, 0o600);
      return result;
    }, { psTimeoutMs: this.psTimeoutMs, host: this.host });
  }

  /** The leases in the file, in file order. */
  async list(): Promise<PortLease[]> {
    return (await readJson<PortsFile>(this.file, { version: 1, leases: [] })).leases;
  }

  /**
   * Gives each request a port, in order, under the registry lock. A port is taken when another
   * owner's run still holds it, when a service holds it, or when the bind check fails.
   * Throws `dev.port.taken` for a strict request and `dev.port.exhausted` when the scan finds nothing.
   */
  claim(requests: PortRequest[], kind: PortLease['kind'] = 'surface'): Promise<Record<string, number>> {
    return this.update(async (data) => {
      const given: Record<string, number> = {};
      for (const req of requests) {
        const port = await this.pick(data.leases, req, kind);
        data.leases = data.leases.filter((l) => l.owner !== req.owner && l.port !== port);
        const holder = kind === 'service' ? { pid: 0, start: null } : this.holder;
        data.leases.push({ port, owner: req.owner, kind, pid: holder.pid, start: holder.start, updatedAt: this.clock.date().toISOString() });
        given[req.owner] = port;
      }
      return given;
    });
  }

  /**
   * A service port gets no bind check: its own container may hold it. Docker reports a real conflict.
   * With `probe`, only the port of the owner's own lease skips the check.
   */
  private async pick(leases: PortLease[], req: PortRequest, kind: PortLease['kind']): Promise<number> {
    const takenByOther = (port: number): boolean =>
      leases.some((l) => l.port === port && l.owner !== req.owner && (l.kind === 'service' || (l.pid > 0 && sameProcess(l.pid, l.start, this.psTimeoutMs, this.host))));
    const sticky = leases.find((l) => l.owner === req.owner)?.port;
    const candidates = req.strict ? [req.port] : [...(sticky === undefined ? [] : [sticky]), ...range(req.port, this.scan)];
    for (const port of candidates) {
      if (takenByOther(port)) continue;
      if ((kind === 'service' && (!req.probe || port === sticky)) || (await this.isFree(port))) return port;
    }
    if (req.strict) {
      const other = leases.find((l) => l.port === req.port && l.owner !== req.owner);
      const by = other && takenByOther(req.port) ? ` by ${other.owner}` : '';
      throw new LaunchwrightError('dev.port.taken', `Port ${req.port} for ${ownerLabel(req.owner)} is in use${by}. Free it, or pick another port.`, {
        context: { port: req.port, owner: req.owner },
      });
    }
    throw new LaunchwrightError('dev.port.exhausted', `No free port from ${req.port} to ${req.port + this.scan - 1} for ${ownerLabel(req.owner)}.`, {
      context: { port: req.port, owner: req.owner },
    });
  }

  /** Marks the ports of run `pid` as not held. The leases stay as hints for the next run. */
  release(pid: number = this.holder.pid): Promise<void> {
    return this.update(async (data) => {
      for (const lease of data.leases) {
        if (lease.kind === 'surface' && lease.pid === pid) lease.pid = 0;
      }
    });
  }

  /** Removes the leases of these owners, for example the services of `lw services down`. */
  drop(owners: string[]): Promise<void> {
    return this.update(async (data) => {
      data.leases = data.leases.filter((l) => !owners.includes(l.owner));
    });
  }
}

function range(from: number, count: number): number[] {
  const out: number[] = [];
  for (let p = from; p < from + count && p <= 65535; p += 1) out.push(p);
  return out;
}

/** The last part of an owner key: the surface or service name. */
function ownerLabel(owner: string): string {
  return owner.slice(owner.lastIndexOf('#') + 1);
}
