import { posix, win32 } from 'node:path';
import { LaunchwrightError, messageOf, z } from '@launchwrighthq/kernel';
import type { Platform } from './platform.mts';

/**
 * Parses TOML text into a table, such as `parse` of `smol-toml`. The caller gives it, so this
 * package needs no TOML parser of its own. A thrown error can hold the `line` of the fault.
 */
export type TomlParser = (text: string) => unknown;

/** The name of the machine file inside the machine folder. */
export const MACHINE_FILE = 'tailnet.toml';

/** The defaults of the machine keys that depend on no machine fact. */
export const MACHINE_DEFAULTS = {
  loginServer: 'https://controlplane.tailscale.com',
  nodeName: '{instance}-{machine}',
  tags: ['tag:dev'],
  authKeyFile: 'tailnet-authkey',
  policyCredentialFile: 'tailnet-policy-credential',
  pipePrefix: 'dev-tailscale-',
  fleet: { brokerTags: ['tag:dev-broker'], hostTags: ['tag:dev-gpu'], credentialFile: 'tailnet-api-credential', keyTtlSeconds: 900 },
  local: { address: '127.0.0.2', certMaxAgeHours: 12 },
  lan: { firewall: 'auto' },
} as const;

const text = z.string().min(1);
const list = z.array(text);

/** A MagicDNS suffix such as `example-tailnet.ts.net`: DNS labels in lower case, with no leading or trailing dot. */
export const TAILNET_SUFFIX = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/** The keys of `tailnet.toml`. Each is optional, and an unknown key fails. */
const machineFile = z.strictObject({
  loginServer: text.optional(),
  tailnet: z.string().regex(TAILNET_SUFFIX, 'expected a MagicDNS suffix in lower case, such as "example-tailnet.ts.net", with no leading or trailing dot').optional(),
  machine: text.optional(),
  nodeName: text.optional(),
  tags: list.optional(),
  authKeyFile: text.optional(),
  policyCredentialFile: text.optional(),
  pipePrefix: text.optional(),
  fleet: z.strictObject({ brokerTags: list.optional(), hostTags: list.optional(), credentialFile: text.optional(), keyTtlSeconds: z.number().int().positive().optional() }).optional(),
  local: z.strictObject({ address: text.optional(), node: text.optional(), certMaxAgeHours: z.number().positive().optional() }).optional(),
  lan: z.strictObject({ address: text.optional(), allow: list.optional(), dnsHook: text.optional(), firewall: z.enum(['auto', 'none']).optional() }).optional(),
});

/** The facts of one machine and its tailnet: each key of `tailnet.toml` with its default. */
export interface MachineConfig {
  /** The control server of `tailscale up`. */
  loginServer: string;
  /** The MagicDNS suffix of the dev tailnet. Undefined until `setup` writes it: no command then checks the tailnet of an instance. */
  tailnet: string | undefined;
  /** The machine part of a node name. */
  machine: string;
  /** The node name template, with `{instance}` and `{machine}`. */
  nodeName: string;
  /** The tags of a surface instance. An empty list sends none. */
  tags: string[];
  /** The optional auth key file. */
  authKeyFile: string;
  /** The file of the OAuth client secret that reads and writes the tailnet policy, mode `0600`. */
  policyCredentialFile: string;
  /** The named pipe prefix (Windows only). */
  pipePrefix: string;
  fleet: {
    /** The tags of a broker instance. */
    brokerTags: string[];
    /** The tags of a host that joins. */
    hostTags: string[];
    /** The API credential file of the host join. */
    credentialFile: string;
    /** The life of a join key, in seconds. */
    keyTtlSeconds: number;
  };
  local: {
    /** The loopback address of local access. */
    address: string;
    /** The Node binary of the local access service. */
    node: string;
    /** The age at which the program asks for the certificate again, in hours. */
    certMaxAgeHours: number;
  };
  lan: {
    /** The LAN address of this machine. Undefined while LAN access is off. */
    address: string | undefined;
    /** The allowed IPv4 addresses or CIDRs. */
    allow: string[];
    /** The absolute path of the DNS hook. */
    dnsHook: string | undefined;
    /** `auto` writes the firewall rules. `none` writes no rule. */
    firewall: 'auto' | 'none';
  };
}

/** What the reader needs beside the file text. The command layer reads each value. */
export interface MachineFacts {
  /** The machine folder that holds `tailnet.toml`. */
  machineDir: string;
  /** The host name of the machine, with or without its domain. */
  hostName: string;
  /** The Node binary that runs `lw`: the default of `local.node`. */
  nodeBinary: string;
  platform: Platform;
}

/** The machine part of a node name from a host name: to the first dot, lower case, each other character as `-`. */
export function machineName(hostName: string): string {
  return (hostName.split('.')[0] ?? '').toLowerCase().replace(/[^a-z0-9-]/g, '-');
}

const TABLE = /^\s*\[\s*([^\]]+?)\s*\]\s*(#.*)?$/;
const ASSIGNMENT = /^\s*([A-Za-z0-9_."'-]+)\s*=/;

const parts = (key: string): string[] => key.split('.').map((part) => part.trim().replace(/^["']|["']$/g, ''));

/** The key path that each line of a TOML text sets, or undefined for a line that sets none. */
function linePaths(source: string): Array<string[] | undefined> {
  let table: string[] = [];
  return source.split('\n').map((line) => {
    const header = TABLE.exec(line);
    if (header) {
      table = parts(header[1] as string);
      return undefined;
    }
    const assignment = ASSIGNMENT.exec(line);
    return assignment ? [...table, ...parts(assignment[1] as string)] : undefined;
  });
}

/** The 1-based line that sets `path`, else the line of its nearest parent key, else 1. */
function lineOf(source: string, path: readonly string[]): number {
  const paths = linePaths(source);
  for (let length = path.length; length > 0; length--) {
    const wanted = path.slice(0, length).join('.');
    const index = paths.findIndex((found) => found?.join('.') === wanted);
    if (index >= 0) return index + 1;
  }
  return 1;
}

function configError(file: string, message: string, context: Record<string, unknown>, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('tunnel.tailnet.config', `${file}: ${message}`, { ...(cause === undefined ? {} : { cause }), context: { file, ...context } });
}

/** The part of a schema issue that the error reads. An `unrecognized_keys` issue holds `keys`. */
interface Issue {
  code?: string;
  path: PropertyKey[];
  message: string;
  keys?: string[];
}

/** The first issue of a failed parse as an error that holds the key and its line. */
function issueError(file: string, source: string, issue: Issue): LaunchwrightError {
  const path = issue.path.map(String);
  if (issue.code === 'unrecognized_keys') {
    const key = [...path, issue.keys?.[0] ?? ''];
    const line = lineOf(source, key);
    return configError(file, `unknown key "${key.join('.')}" on line ${line}. Delete it, or correct its name.`, { key: key.join('.'), line });
  }
  const line = lineOf(source, path);
  return configError(file, `key "${path.join('.')}" on line ${line} is not valid: ${issue.message}.`, { key: path.join('.'), line });
}

/**
 * Reads the text of `tailnet.toml` into the machine config, with the default of each absent key.
 * `source` is null when the file does not exist. Throws `tunnel.tailnet.config` for an unknown
 * key or a bad value, with the key and its line, and for text that is not TOML.
 */
export function readMachineFile(source: string | null, facts: MachineFacts, parse: TomlParser): MachineConfig {
  const path = facts.platform === 'win32' ? win32 : posix;
  const file = path.join(facts.machineDir, MACHINE_FILE);
  let raw: unknown;
  try {
    raw = source === null ? {} : parse(source);
  } catch (err) {
    const line = (err as { line?: number }).line;
    throw configError(file, `not valid TOML${line === undefined ? '' : ` on line ${line}`}: ${messageOf(err).split('\n')[0]}`, { ...(line === undefined ? {} : { line }) }, err);
  }
  const parsed = machineFile.safeParse(raw);
  if (!parsed.success) throw issueError(file, source ?? '', parsed.error.issues[0] as Issue);
  const set = parsed.data;
  const inDir = (name: string): string => path.join(facts.machineDir, name);
  return {
    loginServer: set.loginServer ?? MACHINE_DEFAULTS.loginServer,
    tailnet: set.tailnet,
    machine: set.machine ?? machineName(facts.hostName),
    nodeName: set.nodeName ?? MACHINE_DEFAULTS.nodeName,
    tags: set.tags ?? [...MACHINE_DEFAULTS.tags],
    authKeyFile: set.authKeyFile ?? inDir(MACHINE_DEFAULTS.authKeyFile),
    policyCredentialFile: set.policyCredentialFile ?? inDir(MACHINE_DEFAULTS.policyCredentialFile),
    pipePrefix: set.pipePrefix ?? MACHINE_DEFAULTS.pipePrefix,
    fleet: {
      brokerTags: set.fleet?.brokerTags ?? [...MACHINE_DEFAULTS.fleet.brokerTags],
      hostTags: set.fleet?.hostTags ?? [...MACHINE_DEFAULTS.fleet.hostTags],
      credentialFile: set.fleet?.credentialFile ?? inDir(MACHINE_DEFAULTS.fleet.credentialFile),
      keyTtlSeconds: set.fleet?.keyTtlSeconds ?? MACHINE_DEFAULTS.fleet.keyTtlSeconds,
    },
    local: {
      address: set.local?.address ?? MACHINE_DEFAULTS.local.address,
      node: set.local?.node ?? facts.nodeBinary,
      certMaxAgeHours: set.local?.certMaxAgeHours ?? MACHINE_DEFAULTS.local.certMaxAgeHours,
    },
    lan: {
      address: set.lan?.address,
      allow: set.lan?.allow ?? [],
      dnsHook: set.lan?.dnsHook,
      firewall: set.lan?.firewall ?? MACHINE_DEFAULTS.lan.firewall,
    },
  };
}

const tomlValue = (value: string | number | readonly string[]): string =>
  typeof value === 'string' || typeof value === 'number' ? JSON.stringify(value) : `[${value.map((item) => JSON.stringify(item)).join(', ')}]`;

/**
 * The text of a new `tailnet.toml`: each key as a comment line with its default from `defaults`,
 * which is `readMachineFile(null, facts, parse)`. A key with no default shows a placeholder. The text
 * sets no key, so a read of it gives `defaults` again.
 */
export function renderMachineFile(defaults: MachineConfig): string {
  const keys: Array<[string, string | number | readonly string[], string]> = [
    ['loginServer', defaults.loginServer, 'The control server of "tailscale up".'],
    ['tailnet', defaults.tailnet ?? '<suffix>', 'The MagicDNS suffix of the dev tailnet. "setup" writes it after the first join.'],
    ['machine', defaults.machine, 'The machine part of a node name.'],
    ['nodeName', defaults.nodeName, 'The node name template.'],
    ['tags', defaults.tags, 'The tags of a surface instance. An empty list sends none.'],
    ['authKeyFile', defaults.authKeyFile, 'The optional auth key file.'],
    ['policyCredentialFile', defaults.policyCredentialFile, 'The OAuth client secret file of "policy --apply", mode 0600.'],
    ['pipePrefix', defaults.pipePrefix, 'The named pipe prefix (Windows only).'],
    ['fleet.brokerTags', defaults.fleet.brokerTags, 'The tags of a broker instance.'],
    ['fleet.hostTags', defaults.fleet.hostTags, 'The tags of a host that joins.'],
    ['fleet.credentialFile', defaults.fleet.credentialFile, 'The API credential file of the host join.'],
    ['fleet.keyTtlSeconds', defaults.fleet.keyTtlSeconds, 'The life of a join key, in seconds.'],
    ['local.address', defaults.local.address, 'The loopback address of local access.'],
    ['local.node', defaults.local.node, 'The Node binary of the local access service.'],
    ['local.certMaxAgeHours', defaults.local.certMaxAgeHours, 'The age at which the certificate is asked for again, in hours.'],
    ['lan.address', defaults.lan.address ?? '<address>', 'The LAN address of this machine. "lw dev tailnet lan on" writes it.'],
    ['lan.allow', defaults.lan.allow, 'The allowed IPv4 addresses or CIDRs. "lw dev tailnet lan on" writes it.'],
    ['lan.dnsHook', defaults.lan.dnsHook ?? '<absolute path>', 'The absolute path of the DNS hook.'],
    ['lan.firewall', defaults.lan.firewall, '"auto" writes the firewall rules. "none" writes no rule.'],
  ];
  const head = ['# The machine file of the dev tailnet. Each key is optional.', '# A line below shows a key with its default. Remove the "# " in front of a key line to set it.'];
  return `${[...head, ...keys.flatMap(([key, value, what]) => ['', `# ${what}`, `# ${key} = ${tomlValue(value)}`])].join('\n')}\n`;
}

/** The index after the value that starts on line `at`: an array can go on over more lines. */
function valueEnd(lines: readonly string[], at: number): number {
  let depth = 0;
  for (let i = at; i < lines.length; i++) {
    const code = (lines[i] as string).replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, '').replace(/#.*$/, '');
    depth += (code.match(/\[/g) ?? []).length - (code.match(/\]/g) ?? []).length;
    if (depth <= 0) return i + 1;
  }
  return lines.length;
}

/** A top key that a command writes. */
export type MachineKey = 'tailnet' | 'machine';

/**
 * The text of `tailnet.toml` with the top key `key` set to `value`. A line that sets the key gets
 * the new value. Else the new line goes after the comment line of the key, else before the first
 * table, else at the end. Each other line stays as it is.
 */
export function setMachineKey(source: string, key: MachineKey, value: string): string {
  const lines = source === '' ? [] : source.replace(/\n$/, '').split('\n');
  const line = `${key} = ${tomlValue(value)}`;
  const set = linePaths(lines.join('\n')).findIndex((path) => path?.length === 1 && path[0] === key);
  const comment = lines.findIndex((l) => l.startsWith(`# ${key} = `));
  const firstTable = lines.findIndex((l) => TABLE.test(l));
  if (set >= 0) lines[set] = line;
  else if (comment >= 0 && (firstTable < 0 || comment < firstTable)) lines.splice(comment + 1, 0, line);
  else if (firstTable >= 0) lines.splice(firstTable, 0, line, '');
  else lines.push(line);
  return `${lines.join('\n')}\n`;
}

/** LAN access as `lan on` sets it. An undefined address clears both keys, as `lan off` does. */
export interface LanAccess {
  address: string | undefined;
  allow: readonly string[];
}

/**
 * The text of `tailnet.toml` with `lan.address` and `lan.allow` set, or without both keys when
 * `lan.address` is undefined. Each other line stays as it is.
 */
export function setLanAccess(source: string, lan: LanAccess): string {
  const lines = source === '' ? [] : source.replace(/\n$/, '').split('\n');
  const paths = linePaths(lines.join('\n'));
  const kept: string[] = [];
  const keptPaths: Array<string[] | undefined> = [];
  for (let i = 0; i < lines.length; ) {
    const key = paths[i]?.join('.');
    const end = key === 'lan.address' || key === 'lan.allow' ? valueEnd(lines, i) : i;
    if (end === i) {
      kept.push(lines[i] as string);
      keptPaths.push(paths[i]);
      i += 1;
    } else i = end;
  }
  if (lan.address === undefined) return kept.length === 0 ? '' : `${kept.join('\n')}\n`;
  const values: Array<[string, string]> = [['address', tomlValue(lan.address)], ['allow', tomlValue(lan.allow)]];
  const header = kept.findIndex((line) => TABLE.exec(line)?.[1]?.trim() === 'lan');
  const firstTable = kept.findIndex((line) => TABLE.test(line));
  if (header >= 0) {
    kept.splice(header + 1, 0, ...values.map(([key, value]) => `${key} = ${value}`));
  } else if (firstTable < 0 || keptPaths.slice(0, firstTable).some((path) => path?.[0] === 'lan')) {
    // A dotted key at the top makes the table, so a `[lan]` header after it is not valid TOML.
    kept.splice(firstTable < 0 ? kept.length : firstTable, 0, ...values.map(([key, value]) => `lan.${key} = ${value}`));
  } else {
    kept.push(...(kept.at(-1) === '' ? [] : ['']), '[lan]', ...values.map(([key, value]) => `${key} = ${value}`));
  }
  return `${kept.join('\n')}\n`;
}
