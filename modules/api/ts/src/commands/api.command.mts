// `lw api import <openapi.json> [out] [--name <Name>] [--check]`: write the types, the typed client
// and the fake of another service from its OpenAPI document (spec v0.2 2.14, `api` row).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, relative, resolve } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type CommandArgs, parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { pathKind } from '@launchwrighthq/kernel/fs';
import { type ImportDocument, pascal, renderImport } from '../services/openapi-import.mts';

export interface ApiCommandOptions {
  /** The project folder. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
}

const USAGE = [
  'usage: lw api import <openapi.json> [out] [--name <Name>] [--check]',
  '  writes the types, create<Name>Client and fake<Name> of the document to out',
  '  (default packages/contract/src/<file name>.gen.mts). --check writes nothing and exits 1 when out is stale.',
];

async function exists(path: string): Promise<boolean> {
  return (await pathKind(path)) !== 'missing';
}

async function runImport(args: string[], opts: ApiCommandOptions): Promise<number> {
  let parsed: CommandArgs<'name', 'check', never>;
  try {
    parsed = parseCommandArgs({ values: ['name'], switches: ['check'] }, args);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    opts.err(error.message);
    for (const line of USAGE) opts.err(line);
    return 2;
  }
  const check = parsed.switches.has('check');
  const name = parsed.values.name;
  const positional = parsed.positionals;
  const [source, target] = positional;
  if (source === undefined || positional.length > 2) {
    for (const line of USAGE) opts.err(line);
    return 2;
  }
  const sourcePath = resolve(opts.cwd, source);
  if (!(await exists(sourcePath))) throw new LaunchwrightError('api.import.read', `${source} does not exist.`, { context: { source } });
  let doc: ImportDocument;
  try {
    doc = JSON.parse(await readFile(sourcePath, 'utf8')) as ImportDocument;
  } catch (cause) {
    if (cause instanceof SyntaxError) throw new LaunchwrightError('api.import.document', `${source} is not JSON.`, { cause, context: { source } });
    throw cause;
  }
  const stem = basename(sourcePath, extname(sourcePath)).replace(/[.-]openapi$/, '');
  const text = renderImport(doc, name ?? pascal(stem), relative(opts.cwd, sourcePath) || source);
  const outPath = resolve(opts.cwd, target ?? `packages/contract/src/${stem}.gen.mts`);
  const shown = relative(opts.cwd, outPath) || outPath;
  if (check) {
    const current = (await exists(outPath)) ? await readFile(outPath, 'utf8') : undefined;
    if (current === text) {
      opts.out(`${shown} is current`);
      return 0;
    }
    opts.err(`stale: ${shown}. Run lw api import ${source}${target === undefined ? '' : ` ${target}`}.`);
    return 1;
  }
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, text);
  opts.out(`wrote ${shown}`);
  return 0;
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const apiCommand = {
  name: 'api',
  summary: 'Import the OpenAPI document of another service: types, a typed client and a fake',
  async run(args: string[], opts: ApiCommandOptions): Promise<number> {
    const [sub, ...rest] = args;
    if (sub !== 'import') {
      for (const line of USAGE) opts.err(line);
      return 2;
    }
    try {
      return await runImport(rest, opts);
    } catch (error) {
      if (!(error instanceof LaunchwrightError)) throw error;
      opts.err(`${error.code}: ${error.message}`);
      return 1;
    }
  },
};

export default apiCommand;
