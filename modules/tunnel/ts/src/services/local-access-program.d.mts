import type { Server, Socket } from 'node:net';

/** One instance that local access answers for. */
export interface ProgramInstance {
  name: string;
  /** The DNS name of the node, from `Self.DNSName`. */
  dnsName: string;
  /** The socket or the named pipe of its tailscaled. Undefined means the system daemon. */
  endpoint?: string;
}

/** The JSON config file of the program. */
export interface ProgramConfig {
  /** The tailscale CLI: a name on `PATH`, or a path. */
  tailscale: string;
  /** The folder of the certificate and key files. */
  certDir: string;
  certMaxAgeHours: number;
  instances: ProgramInstance[];
  /** LAN access. Without it, each connection to an address outside loopback closes. */
  lan?: { address: string; allow: string[] };
}

export interface ProgramListener {
  address: string;
  port: number;
}

export interface ProgramArgs {
  config: string;
  listen: ProgramListener[];
  inetd: boolean;
  log: string | undefined;
}

/** The two addresses of a TCP connection that the allowlist reads. */
export interface ProgramConnection {
  localAddress?: string | undefined;
  remoteAddress?: string | undefined;
}

/** A TCP connection as `accept` uses it. A `net.Socket` fits. */
export interface ProgramSocket extends ProgramConnection {
  destroy(): unknown;
}

export interface ProgramDeps {
  /** Runs a tool and resolves with its stdout. Rejects on a failed start or exit. */
  run(file: string, args: string[]): Promise<string>;
  /** The time in milliseconds since the epoch. */
  now(): number;
  log(line: string): void;
  /** A `process.platform` value. `win32` gets no file mode on the key file. */
  platform: string;
  /** The open connections of one listener. Default `MAX_CONNECTIONS`. */
  maxConnections?: number;
  /** Runs `run` once after `ms` and returns its cancel. Default `setTimeout`. */
  later?(run: () => void, ms: number): () => void;
  /** Makes the TCP server of one listener. Default `net.createServer`. */
  createServer?(accept: (socket: Socket) => void): Server;
}

/** The Serve target of each instance and port, cached for `ttlMs`. */
export interface ServeTargets {
  get(config: ProgramConfig, instance: ProgramInstance, port: number): Promise<{ host: string; port: number } | undefined>;
  drop(instance: ProgramInstance, port: number): void;
}

export interface CertificateFiles {
  cert: string;
  key: string;
}

export interface LocalAccess {
  /** Takes one TCP connection: closes a LAN peer outside the allowlist, else starts TLS. */
  accept(socket: ProgramSocket): void;
  /**
   * Listens on each address and port, and resolves with the bound ones. An address that the
   * machine does not hold yet binds later, and each other error rejects.
   */
  listen(listeners: ProgramListener[]): Promise<ProgramListener[]>;
  close(): Promise<void>;
  /** The certificate files of an instance, after `tailscale cert` when they are absent or old. */
  certificateFiles(config: ProgramConfig, instance: ProgramInstance): Promise<CertificateFiles>;
}

export function parseArgs(argv: readonly string[]): ProgramArgs;
export function ipv4Number(text: string): number | undefined;
export function parseLanEntry(entry: string): { base: number; bits: number } | undefined;
export function allows(allow: readonly string[], address: string | undefined): boolean;
export function admits(connection: ProgramConnection, lan: { allow: readonly string[] } | undefined): boolean;
export function findInstance<T extends { dnsName: string }>(instances: readonly T[], serverName: string | false | undefined): T | undefined;
export function serveTarget(out: string, port: number): { host: string; port: number } | undefined;
export function certAction(mtimeMs: number | undefined, nowMs: number, maxAgeHours: number): 'renew' | 'keep';
export function certArgs(endpoint: string | undefined, files: CertificateFiles, dnsName: string): string[];
export function badGateway(instance: string, reason: string): string;
export function checkConfig(raw: unknown): ProgramConfig;
export function createLocalAccess(readConfig: () => ProgramConfig, deps: ProgramDeps): LocalAccess;
export const TARGET_CACHE_MS: number;
export const MAX_CONNECTIONS: number;
export const LISTEN_RETRY_MS: number;
export function serveTargets(deps: Pick<ProgramDeps, 'run' | 'now'>, ttlMs?: number): ServeTargets;
export function configReader(file: string): () => ProgramConfig;
export function main(argv: readonly string[]): Promise<void>;
