#!/usr/bin/env node
// Local access of the dev tailnet: this machine answers for its own instances. The program ends
// TLS for the DNS name of an instance and pipes the bytes to the target of its Serve handler.
// It uses Node built-ins only, because a service runs a copy of this one file.
//   node local-access.mjs --config <file> --listen <address>:<port> [--listen ...] [--log <file>]
//   node local-access.mjs --config <file> --inetd [--log <file>]     one connection on stdin (launchd)
// The config file is JSON: { tailscale, certDir, certMaxAgeHours, instances: [{ name, dnsName,
// endpoint }], lan?: { address, allow } }. The program reads it again when its mtime changes.
import { execFile } from 'node:child_process';
import { appendFileSync, chmodSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';
import tls from 'node:tls';
import { pathToFileURL } from 'node:url';

const HOUR_MS = 3_600_000;
/** The time before a failed certificate request runs again while an old certificate still serves. */
const CERT_RETRY_MS = 60_000;
/** The time that one tailscale call gets. `tailscale cert` waits for the certificate authority. */
const RUN_TIMEOUT_MS = 120_000;
/** The time that one answer of `tailscale serve status` serves the connections of its port. */
export const TARGET_CACHE_MS = 5_000;
/** The open connections of one listener. Past it, the listener closes each new connection at once. */
export const MAX_CONNECTIONS = 256;
/** The time between two tries to listen on an address that the machine does not hold yet. */
export const LISTEN_RETRY_MS = 5_000;

/** An error with a code, so a caller and a test can tell the faults apart. */
function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

/** The address and the port of `<address>:<port>`. Port 0 takes a free port. */
function listenerOf(value) {
  const at = value.lastIndexOf(':');
  const port = Number(value.slice(at + 1));
  if (at < 1 || !Number.isInteger(port) || port < 0 || port > 65535) throw fail('local-access.usage', `--listen needs <address>:<port>, not "${value}".`);
  return { address: value.slice(0, at), port };
}

/** The arguments of the program: `--config`, each `--listen`, `--inetd` and `--log`. */
export function parseArgs(argv) {
  const args = { config: undefined, listen: [], inetd: false, log: undefined };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--inetd') {
      args.inetd = true;
      continue;
    }
    const value = argv[++i];
    if (value === undefined || !['--config', '--listen', '--log'].includes(flag)) throw fail('local-access.usage', `Unknown or incomplete argument "${flag}".`);
    if (flag === '--listen') args.listen.push(listenerOf(value));
    else args[flag.slice(2)] = value;
  }
  if (args.config === undefined) throw fail('local-access.usage', 'Give --config <file>.');
  if (!args.inetd && args.listen.length === 0) throw fail('local-access.usage', 'Give --listen <address>:<port>, or --inetd.');
  return args;
}

/** The number of a dotted IPv4 address, or undefined for other text. */
export function ipv4Number(text) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (!match) return undefined;
  const octets = match.slice(1).map(Number);
  if (octets.some((octet) => octet > 255)) return undefined;
  return octets.reduce((sum, octet) => sum * 256 + octet, 0);
}

/** An allowlist entry as a base address and prefix bits: an IPv4 address or a CIDR. Undefined for other text. */
export function parseLanEntry(entry) {
  const [address, bits, ...rest] = String(entry).split('/');
  const base = ipv4Number(address ?? '');
  if (base === undefined || rest.length > 0) return undefined;
  if (bits === undefined) return { base, bits: 32 };
  if (!/^\d{1,2}$/.test(bits) || Number(bits) > 32) return undefined;
  return { base, bits: Number(bits) };
}

/** An address as the socket gives it, without the IPv4-mapped IPv6 prefix. */
function plainAddress(address) {
  return String(address ?? '').replace(/^::ffff:/i, '');
}

/** True when `address` is in one entry of `allow`. */
export function allows(allow, address) {
  const number = ipv4Number(plainAddress(address));
  if (number === undefined) return false;
  return allow.some((entry) => {
    const parsed = parseLanEntry(entry);
    if (parsed === undefined) return false;
    const mask = parsed.bits === 0 ? 0 : (~0 << (32 - parsed.bits)) >>> 0;
    return ((number & mask) >>> 0) === ((parsed.base & mask) >>> 0);
  });
}

/**
 * True when the connection may start TLS. A connection to a loopback address has no allowlist.
 * Each other one is a LAN connection, and its peer must be in `lan.allow`.
 */
export function admits(connection, lan) {
  if (plainAddress(connection.localAddress).startsWith('127.')) return true;
  return allows(lan?.allow ?? [], connection.remoteAddress);
}

const hostName = (name) => String(name ?? '').toLowerCase().replace(/\.$/, '');

/** The instance whose DNS name is the server name of a connection. */
export function findInstance(instances, serverName) {
  const wanted = hostName(serverName);
  return wanted === '' ? undefined : instances.find((instance) => hostName(instance.dnsName) === wanted);
}

function proxyTarget(proxy) {
  if (typeof proxy !== 'string' || !URL.canParse(proxy)) return undefined;
  const url = new URL(proxy);
  const port = url.port === '' ? (url.protocol === 'http:' ? 80 : 443) : Number(url.port);
  return { host: url.hostname.replace(/^\[|\]$/g, ''), port };
}

/** The proxy target of the Serve handler on `port`, from the output of `tailscale serve status --json`. */
export function serveTarget(out, port) {
  const status = out.trim() === '' ? {} : JSON.parse(out);
  for (const [name, web] of Object.entries(status?.Web ?? {})) {
    if (!name.endsWith(`:${port}`)) continue;
    for (const handler of Object.values(web?.Handlers ?? {})) {
      const target = proxyTarget(handler?.Proxy);
      if (target !== undefined) return target;
    }
  }
  return undefined;
}

/** `renew` for no certificate (`mtimeMs` undefined) and for one of `maxAgeHours` or older. */
export function certAction(mtimeMs, nowMs, maxAgeHours) {
  return mtimeMs === undefined || nowMs - mtimeMs >= maxAgeHours * HOUR_MS ? 'renew' : 'keep';
}

const daemonArgs = (endpoint) => (endpoint ? ['--socket', endpoint] : []);

/** The arguments of `tailscale cert` that write the certificate and the key of `dnsName`. */
export function certArgs(endpoint, files, dnsName) {
  return [...daemonArgs(endpoint), 'cert', `--cert-file=${files.cert}`, `--key-file=${files.key}`, dnsName];
}

/** The HTTP 502 answer with one line that names the instance. */
export function badGateway(instance, reason) {
  const line = `local access: the instance ${instance} ${reason}.\n`;
  return `HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(line)}\r\nConnection: close\r\n\r\n${line}`;
}

/** The parsed config file. Throws `local-access.config` when a key is absent or has the wrong type. */
export function checkConfig(raw) {
  const text = (value) => typeof value === 'string' && value !== '';
  const instances = Array.isArray(raw?.instances) && raw.instances.every((i) => text(i?.name) && text(i?.dnsName) && (i.endpoint === undefined || text(i.endpoint)));
  const lan = raw?.lan === undefined || (Array.isArray(raw.lan?.allow) && raw.lan.allow.every(text));
  if (!text(raw?.tailscale) || !text(raw?.certDir) || !(raw?.certMaxAgeHours > 0) || !instances || !lan) {
    throw fail('local-access.config', 'The config needs tailscale, certDir, certMaxAgeHours, instances with name and dnsName, and lan.allow when lan is set.');
  }
  return raw;
}

function mtimeOf(file) {
  try {
    return statSync(file).mtimeMs;
  } catch (err) {
    if (err.code === 'ENOENT') return undefined;
    throw err;
  }
}

/** The certificate files of each instance, asked for again through `tailscale cert` at the max age. */
function certificateStore(deps) {
  const contexts = new Map();
  const failedAt = new Map();

  async function files(config, instance) {
    const paths = { cert: join(config.certDir, `${instance.dnsName}.crt`), key: join(config.certDir, `${instance.dnsName}.key`) };
    const mtime = mtimeOf(paths.cert);
    const retryAt = (failedAt.get(instance.dnsName) ?? -Infinity) + CERT_RETRY_MS;
    if (certAction(mtime, deps.now(), config.certMaxAgeHours) === 'keep' || (mtime !== undefined && deps.now() < retryAt)) return paths;
    mkdirSync(config.certDir, { recursive: true, mode: 0o700 });
    try {
      await deps.run(config.tailscale, certArgs(instance.endpoint, paths, instance.dnsName));
      if (deps.platform !== 'win32') chmodSync(paths.key, 0o600);
      failedAt.delete(instance.dnsName);
    } catch (err) {
      if (mtime === undefined) throw err;
      failedAt.set(instance.dnsName, deps.now());
      deps.log(`local access: tailscale cert failed for the instance ${instance.name}, and the old certificate stays: ${err.message}`);
    }
    return paths;
  }

  async function context(config, instance) {
    const paths = await files(config, instance);
    const mtime = mtimeOf(paths.cert);
    const cached = contexts.get(instance.dnsName);
    if (cached !== undefined && cached.mtime === mtime) return cached.context;
    const made = tls.createSecureContext({ cert: readFileSync(paths.cert), key: readFileSync(paths.key) });
    contexts.set(instance.dnsName, { mtime, context: made });
    return made;
  }

  return { files, context };
}

/**
 * The Serve target of each instance and port, from one `tailscale serve status` per `ttlMs`. Many
 * connections at once share one call. A failed call is not kept.
 */
export function serveTargets(deps, ttlMs = TARGET_CACHE_MS) {
  const cache = new Map();
  const keyOf = (instance, port) => `${instance.endpoint ?? ''}\n${port}`;
  return {
    get(config, instance, port) {
      const key = keyOf(instance, port);
      const held = cache.get(key);
      if (held !== undefined && deps.now() - held.at < ttlMs) return held.target;
      const target = deps.run(config.tailscale, [...daemonArgs(instance.endpoint), 'serve', 'status', '--json']).then((out) => serveTarget(out, port));
      cache.set(key, { at: deps.now(), target });
      target.catch(() => cache.delete(key));
      return target;
    },
    /** Forgets the target of a port whose program did not answer: the next connection asks again. */
    drop(instance, port) {
      cache.delete(keyOf(instance, port));
    },
  };
}

/** The checked config of `file`, read again only when its mtime changes. */
export function configReader(file) {
  let held;
  return () => {
    const mtime = statSync(file).mtimeMs;
    if (held === undefined || held.mtime !== mtime) held = { mtime, config: checkConfig(JSON.parse(readFileSync(file, 'utf8'))) };
    return held.config;
  };
}

/** Sends the bytes of an open TLS connection to the Serve target of its instance, or answers 502. */
async function forward(socket, config, deps, targets) {
  const instance = findInstance(config.instances, socket.servername);
  const refuse = (reason) => {
    socket.resume();
    socket.end(badGateway(instance.name, reason));
  };
  let target;
  try {
    target = await targets.get(config, instance, socket.localPort);
  } catch (err) {
    deps.log(`local access: no Serve status of the instance ${instance.name}: ${err.message}`);
    return refuse('has no daemon that answers. Start its dev run');
  }
  if (target === undefined) return refuse(`has no Serve handler on port ${socket.localPort}. Start its dev run`);
  const upstream = net.connect(target);
  upstream.once('error', () => {
    targets.drop(instance, socket.localPort);
    refuse(`has a Serve handler for port ${target.port}, and no program listens there. Start its dev run`);
  });
  upstream.once('connect', () => {
    upstream.removeAllListeners('error');
    upstream.on('error', () => socket.destroy());
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
  socket.once('close', () => upstream.destroy());
}

/** The TCP listeners of local access. `accept(socket)` takes each connection. */
function listeners(accept, deps) {
  const servers = [];
  const cancels = new Set();
  const later = deps.later ?? startTimer;
  const createServer = deps.createServer ?? net.createServer;
  let closed = false;

  async function bind({ address, port }) {
    const server = createServer(accept);
    server.maxConnections = deps.maxConnections ?? MAX_CONNECTIONS;
    servers.push(server);
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, address, resolve);
      });
    } catch (err) {
      servers.splice(servers.indexOf(server), 1);
      throw err;
    }
    const bound = { address, port: server.address()?.port ?? port };
    deps.log(`local access: listens on ${address}:${bound.port}`);
    return bound;
  }

  /** Binds `listener` again after `LISTEN_RETRY_MS`, until it listens. Logs one line per new error code. */
  function retry(listener, code, loggedCode) {
    if (closed) return;
    if (code !== loggedCode) deps.log(`local access: cannot listen on ${listener.address}:${listener.port} yet (${code}). It tries again every ${LISTEN_RETRY_MS / 1000} seconds.`);
    const cancel = later(() => {
      cancels.delete(cancel);
      bind(listener).catch((err) => retry(listener, err.code, code));
    }, LISTEN_RETRY_MS);
    cancels.add(cancel);
  }

  /**
   * Listens on each `{ address, port }` and resolves with the bound ones. An address that the
   * machine does not hold yet, such as a Wi-Fi address at boot, binds later and stops no other
   * listener. Each other error rejects.
   */
  async function listen(wanted) {
    const bound = [];
    for (const listener of wanted) {
      try {
        bound.push(await bind(listener));
      } catch (err) {
        if (err.code !== 'EADDRNOTAVAIL') throw err;
        retry(listener, err.code);
      }
    }
    return bound;
  }

  async function close() {
    closed = true;
    for (const cancel of cancels) cancel();
    cancels.clear();
    await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
  }

  return { listen, close };
}

/**
 * Local access on the given parts. `readConfig()` gives the checked config for each connection.
 * `deps` holds `run(file, args)` (resolves with stdout), `now()`, `log(line)`, `platform` and the
 * optional `maxConnections`, `later` and `createServer`. `accept(socket)` takes one TCP
 * connection: it closes a LAN peer outside the allowlist, else starts TLS.
 */
export function createLocalAccess(readConfig, deps) {
  const certificates = certificateStore(deps);
  const targets = serveTargets(deps);
  const tlsServer = tls.createServer({
    SNICallback(serverName, done) {
      Promise.resolve()
        .then(() => {
          const config = readConfig();
          const instance = findInstance(config.instances, serverName);
          if (instance === undefined) throw fail('local-access.name', `no instance has the DNS name ${serverName}`);
          return certificates.context(config, instance);
        })
        .then(
          (context) => done(null, context),
          (err) => {
            deps.log(`local access: no certificate for ${serverName}: ${err.message}`);
            done(err);
          },
        );
    },
  });
  // A failed handshake ends one connection. Its reason is in the line that SNICallback logs.
  tlsServer.on('tlsClientError', (_err, socket) => socket.destroy());
  tlsServer.on('secureConnection', (socket) => {
    socket.on('error', () => socket.destroy());
    Promise.resolve()
      .then(() => forward(socket, readConfig(), deps, targets))
      .catch((err) => {
        deps.log(`local access: a connection for ${socket.servername} failed: ${err.message}`);
        socket.destroy();
      });
  });

  function accept(socket) {
    let config;
    try {
      config = readConfig();
    } catch (err) {
      deps.log(`local access: the config is not readable: ${err.message}`);
      socket.destroy();
      return;
    }
    if (!admits(socket, config.lan)) {
      deps.log(`local access: closed a LAN connection from ${plainAddress(socket.remoteAddress)}, which lan.allow does not hold.`);
      socket.destroy();
      return;
    }
    tlsServer.emit('connection', socket);
  }

  return { accept, ...listeners(accept, deps), certificateFiles: certificates.files };
}

/** Runs `run` once after `ms`. The returned function cancels it. */
function startTimer(run, ms) {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
}

function runTool(file, args) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: RUN_TIMEOUT_MS, windowsHide: true }, (err, stdout, stderr) => {
      if (err) reject(fail('local-access.tool', `${file} ${args.join(' ')}: ${String(stderr).trim().split('\n')[0] || err.message}`));
      else resolve(stdout);
    });
  });
}

/** Runs the program with the arguments of the command line. */
export async function main(argv) {
  const args = parseArgs(argv);
  // Under launchd, stdout and stderr are the connection, so a line goes to the log file or nowhere.
  const print = args.inetd ? () => undefined : (line) => console.log(line);
  const log = args.log === undefined ? print : (line) => appendFileSync(args.log, `${new Date().toISOString()} ${line}\n`);
  const access = createLocalAccess(configReader(args.config), { run: runTool, now: () => Date.now(), log, platform: process.platform });
  if (args.inetd) {
    const socket = new net.Socket({ fd: 0, readable: true, writable: true });
    socket.once('close', () => process.exit(0));
    access.accept(socket);
    return;
  }
  await access.listen(args.listen);
}

// A bundle that holds this file never starts the program: only a file with the program name does.
if (/\/local-access(-program)?\.mjs$/.test(import.meta.url) && process.argv[1] !== undefined && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`local access: ${err.message}`);
    process.exit(err.code === 'local-access.usage' ? 2 : 1);
  });
}
