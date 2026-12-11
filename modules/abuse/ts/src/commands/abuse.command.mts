// `lw abuse disposable update`: downloads a disposable-domain list and writes it sorted and deduped.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { parseCommandArgs, runCommand, UsageError } from '@launchwrighthq/kernel/args';
import { abuseConfig } from '../config.mts';
import { BUNDLED_LIST, DEFAULT_LIST_URL, parseList, renderList } from '../services/disposable.mts';
import { needPeer, peers } from '../services/peers.mts';

/** The fetch of the list download, in the shape of `SafeFetch` of `http`. */
export type ListFetch = (url: URL, init: { timeoutMs: number }) => Promise<Response>;

export interface AbuseCommandOptions {
  /** The directory that `lw` runs in. Relative paths resolve against it. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The fetch of the download. Default: `safeFetch` of `http`, which refuses private addresses. */
  fetch?: ListFetch;
  /** The config sections of the project. Section `abuse` gives `disposable.downloadTimeoutMs`. */
  config?: Record<string, unknown>;
}

const USAGE = [
  'usage: lw abuse disposable update [--from URL] [--out FILE] [--min N]',
  '         download a disposable-domain list (one domain per line, # comments) through safeFetch,',
  '         and write it sorted and deduped. Defaults: the public disposable-email-domains list,',
  '         the list that ships with @launchwrighthq/abuse, and 1000 domains at least.',
];

const FLAGS = ['from', 'out', 'min'] as const;

type Flags = Partial<Record<(typeof FLAGS)[number], string>>;

function parseFlags(args: string[]): Flags {
  const { positionals, values } = parseCommandArgs({ values: FLAGS }, args);
  if (positionals.length > 0) throw new UsageError(`unknown argument ${positionals[0]}`);
  for (const [name, value] of Object.entries(values)) if (value === '') throw new UsageError(`--${name} needs a value`);
  return values;
}

async function download(url: string, fetchFn: ListFetch, timeoutMs: number): Promise<string> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch (cause) {
    throw new UsageError(`--from ${url} is not a URL: ${messageOf(cause)}`);
  }
  if (parsed.protocol !== 'https:') throw new UsageError(`--from must be an https URL, not ${parsed.protocol}`);
  let res: Response;
  try {
    res = await fetchFn(parsed, { timeoutMs });
  } catch (cause) {
    if (cause instanceof LaunchwrightError) throw cause;
    throw new LaunchwrightError('abuse.disposable.fetch', `Cannot download ${parsed.origin}${parsed.pathname}`, { cause, context: { url: parsed.toString() } });
  }
  if (!res.ok) {
    throw new LaunchwrightError('abuse.disposable.fetch', `${parsed.origin}${parsed.pathname} answered HTTP ${res.status}`, { context: { url: parsed.toString(), status: res.status } });
  }
  return res.text();
}

async function update(flags: Flags, opts: AbuseCommandOptions): Promise<number> {
  const from = flags.from ?? DEFAULT_LIST_URL;
  const min = flags.min === undefined ? 1000 : Number(flags.min);
  if (!Number.isInteger(min) || min < 1) throw new UsageError('--min must be a positive integer');
  const file = flags.out === undefined ? fileURLToPath(BUNDLED_LIST) : isAbsolute(flags.out) ? flags.out : join(opts.cwd, flags.out);
  const { downloadTimeoutMs } = abuseConfig.parse(opts.config?.['abuse'] ?? {}).disposable;
  const text = renderList(await download(from, opts.fetch ?? needPeer(peers.http, 'http').safeFetch, downloadTimeoutMs), from, min);
  try {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
  } catch (cause) {
    throw new LaunchwrightError('abuse.disposable.write', `Cannot write ${file}`, { cause, context: { file } });
  }
  opts.out(`wrote ${file}: ${parseList(text).length} domains from ${from}`);
  return 0;
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const abuseCommand = {
  name: 'abuse',
  summary: 'Update the disposable-domain list of the abuse module',
  async run(args: string[], opts: AbuseCommandOptions): Promise<number> {
    const [group, sub, ...rest] = args;
    return runCommand(async () => {
      if (group !== 'disposable' || sub !== 'update') {
        throw new UsageError(group === undefined ? 'no subcommand' : `unknown subcommand ${[group, sub].filter(Boolean).join(' ')}`);
      }
      return await update(parseFlags(rest), opts);
    }, { err: opts.err, lines: USAGE, prefix: 'lw abuse: ', format: (e) => `lw abuse: ${e.message}` });
  },
};

export default abuseCommand;
