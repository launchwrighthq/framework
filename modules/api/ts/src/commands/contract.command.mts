// `lw contract [out] [--check]`: write the typed API clients (TS and Python), the OpenAPI
// documents, the schema snapshot and the Python `tables.py`.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { collectSnapshot, type PythonRunner, pythonAppPackages, type TableMap, tablesPyFiles } from '@launchwrighthq/db';
import type { RouteTable } from '@launchwrighthq/http';
import { APPS_CONTRACT_FILE, appsContractText, LaunchwrightError, type ResolvedApp, resolveImport, sectionApps } from '@launchwrighthq/kernel';
import { type CommandArgs, parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { pathKind } from '@launchwrighthq/kernel/fs';
import { buildCatalogue, type Catalogue } from '../services/catalogue.mts';
import { renderClient } from '../services/client.mts';
import { openApiDocument } from '../services/openapi.mts';
import { renderPythonClient } from '../services/python-client.mts';

export interface ContractCommandOptions {
  /** The project folder. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** Route table sources: file paths and package specifiers. Default: `<path>/src/routes.mts` of each node app of section `apps`. */
  sources?: string[];
  /** The title of the OpenAPI documents. Default: `API`. */
  title?: string;
  /**
   * The schema sources of the merged schema (as `lw db schema` reads them). The CLI passes them.
   * With sources, the command also writes the snapshot and, for a Python app, `tables.py`.
   */
  schemaSources?: string[];
  /**
   * The config sections. Section `db` gives the table map, section `apps` the apps of
   * `contracts/apps.json`, and `contract.python` and `contract.ts` the target folders.
   */
  config?: Record<string, unknown>;
  /** Runs the Python renderer of `tables.py`. Default: `uv run --no-sync python` in the project folder. */
  python?: PythonRunner;
  /**
   * The text of `contracts/config.json`: the TS config registry with the keys of
   * `config.pythonKeys` merged in (`configDocumentText(await projectConfigDocument(registry, opts))`
   * of `@launchwrighthq/config`). The CLI passes it when the project has module `config`.
   */
  configDocument?: (opts: ConfigDocumentOptions) => Promise<string>;
  /**
   * The module sections of `contracts/apps.json`, as `lw apps contract` builds them, and
   * one line per value that they leave out. The CLI passes it. Without it, the file keeps its sections.
   */
  appsSections?: (apps: ResolvedApp[]) => Promise<AppsSections>;
}

/** What `appsSections` gives: undefined `sections` for a project with no Python app. */
export interface AppsSections {
  sections?: Record<string, unknown>;
  dropped: string[];
}

/** What `lw contract` gives the config document export. */
export interface ConfigDocumentOptions {
  cwd: string;
  config?: Record<string, unknown> | undefined;
  python?: PythonRunner | undefined;
}

export const DEFAULT_CLIENT_FILE = 'packages/contract/src/api.gen.mts';
export const OPENAPI_DIR = 'contracts/api';
export const SNAPSHOT_FILE = 'contracts/db/snapshot.json';
/** The apps of the project, which `launchwright.kernel.load_apps` reads. */
export const APPS_FILE = APPS_CONTRACT_FILE;
/** The config document: the TS keys and the Python keys. Setting `config.document` names another file. */
export const CONFIG_FILE = 'contracts/config.json';

/** The config document file of the project: `config.document`, else `CONFIG_FILE`. */
export function configFile(config: Record<string, unknown> | undefined): string {
  const document = (config?.config as { document?: unknown } | undefined)?.document;
  return typeof document === 'string' && document !== '' ? document : CONFIG_FILE;
}
/**
 * The generated TS client in each folder of `contract.ts`. Without `contract.ts` the client goes
 * to `DEFAULT_CLIENT_FILE`, the one package that every node and web app imports.
 */
export const TS_CLIENT = 'api.gen.mts';
/** The generated files in each folder of `contract.python`, else in each package of a Python app (`<app>/src/<package>/`). */
export const PYTHON_TABLES = 'tables.py';
export const PYTHON_CLIENT = 'api_client.py';
/** The route table of a node app, under its path. */
const APP_ROUTES = 'src/routes.mts';

const USAGE = [
  `usage: lw contract [out] [--check]   write the typed API client (default ${DEFAULT_CLIENT_FILE}), ${OPENAPI_DIR}/<version>.openapi.json,`,
  `                                     ${SNAPSHOT_FILE}, ${APPS_FILE}, and ${PYTHON_TABLES} and ${PYTHON_CLIENT} in each folder of contract.python`,
  `                                     (default: each package of <python app>/src/); contract.ts adds ${TS_CLIENT} in each folder it names;`,
  `                                     with module config, config.document (default ${CONFIG_FILE}) with the TS and the Python keys`,
];

function isRouteTable(v: unknown): v is RouteTable {
  return typeof v === 'object' && v !== null && Array.isArray((v as { routes?: unknown }).routes);
}

async function exists(path: string): Promise<boolean> {
  return (await pathKind(path)) !== 'missing';
}

async function load(source: string, cwd: string): Promise<Record<string, unknown>> {
  const local = source.startsWith('.') || source.startsWith('/');
  try {
    const url = local ? pathToFileURL(resolve(cwd, source)).href : pathToFileURL(resolveImport(source, cwd)).href;
    return (await import(url)) as Record<string, unknown>;
  } catch (cause) {
    throw new LaunchwrightError('api.contract.import', `Cannot import route source ${source}.`, { cause, context: { source } });
  }
}

/** The catalogue of every route table that the sources export. */
export async function collectCatalogue(sources: string[], cwd: string): Promise<Catalogue> {
  const tables: RouteTable[] = [];
  for (const source of sources) {
    for (const value of Object.values(await load(source, cwd))) if (isRouteTable(value) && !tables.includes(value)) tables.push(value);
  }
  return buildCatalogue(tables);
}

/** The files of the contract: the client and one OpenAPI document per version, by path. */
export function contractFiles(catalogue: Catalogue, clientFile: string, title = 'API'): Map<string, string> {
  const files = new Map<string, string>([[clientFile, renderClient(catalogue)]]);
  for (const version of catalogue.versions) {
    const doc = openApiDocument(catalogue, version, { title, baseUrl: '/' });
    files.set(`${OPENAPI_DIR}/${version}.openapi.json`, `${JSON.stringify(doc, null, 2)}\n`);
  }
  return files;
}

/**
 * The schema snapshot of the merged schema, the Python API client in each package of the Python
 * app, and the `tables.py` of `tablesPyFiles`: `db.python.tables`, else each of those packages.
 */
async function pythonFiles(catalogue: Catalogue, opts: ContractCommandOptions): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const packages = await pythonTargets(opts);
  if (packages.length > 0) {
    const client = renderPythonClient(catalogue);
    for (const dir of packages) files.set(join(dir, PYTHON_CLIENT), client);
  }
  if (opts.schemaSources === undefined || opts.schemaSources.length === 0) return files;
  const tables = ((opts.config?.db ?? {}) as { tables?: TableMap }).tables ?? {};
  const snapshot = await collectSnapshot(opts.schemaSources, { cwd: opts.cwd, tables });
  files.set(SNAPSHOT_FILE, `${JSON.stringify(snapshot, null, 2)}\n`);
  for (const [file, text] of await tablesPyFiles(snapshot, { cwd: opts.cwd, config: opts.config, python: opts.python, folders: packages })) files.set(file, text);
  return files;
}

/** The section `contract` list of `key`, or undefined when the project sets none. */
function contractList(opts: ContractCommandOptions, key: 'python' | 'ts'): string[] | undefined {
  const list = ((opts.config?.contract ?? {}) as Record<string, unknown>)[key];
  if (list === undefined) return undefined;
  if (!Array.isArray(list) || !list.every((f) => typeof f === 'string')) throw new LaunchwrightError('api.contract.targets', `Config key contract.${key} must be a list of folders.`, { context: { key } });
  return list;
}

/** The folders of `tables.py`: `contract.python`, else each package of each Python app. */
async function pythonTargets(opts: ContractCommandOptions): Promise<string[]> {
  const own = contractList(opts, 'python');
  if (own !== undefined) return own;
  return pythonAppPackages(opts.cwd, projectApps(opts).filter((a) => a.runtime === 'python').map((a) => a.path));
}

function projectApps(opts: ContractCommandOptions): ResolvedApp[] {
  return sectionApps(opts.config ?? {});
}

/** The route table file of each node app that has one. */
async function appRouteSources(opts: ContractCommandOptions): Promise<string[]> {
  const out: string[] = [];
  for (const app of projectApps(opts).filter((a) => a.runtime === 'node')) {
    const file = join(opts.cwd, app.path, APP_ROUTES);
    if (await exists(file)) out.push(file);
  }
  return out;
}

/** The `sections` of the current `contracts/apps.json`, or undefined when it has none or is not JSON. */
async function fileSections(cwd: string): Promise<Record<string, unknown> | undefined> {
  const path = resolve(cwd, APPS_FILE);
  if (!(await exists(path))) return undefined;
  let document: unknown;
  try {
    document = JSON.parse(await readFile(path, 'utf8'));
  } catch (cause) {
    // The file is rewritten from the apps; a file that is not JSON has no sections to keep.
    if (cause instanceof SyntaxError) return undefined;
    throw cause;
  }
  const sections = (document as { sections?: unknown } | null)?.sections;
  return typeof sections === 'object' && sections !== null && !Array.isArray(sections) ? (sections as Record<string, unknown>) : undefined;
}

/** `contracts/apps.json` with the module sections, and the TS client in each folder of `contract.ts`. */
async function appFiles(catalogue: Catalogue, opts: ContractCommandOptions): Promise<Map<string, string>> {
  const apps = projectApps(opts);
  let sections: Record<string, unknown> | undefined;
  if (opts.appsSections) {
    const built = await opts.appsSections(apps);
    for (const line of built.dropped) opts.err(`sections.${line}`);
    sections = built.sections;
  } else {
    sections = await fileSections(opts.cwd);
  }
  const files = new Map<string, string>([[APPS_FILE, appsContractText(apps, sections)]]);
  for (const dir of contractList(opts, 'ts') ?? []) files.set(join(dir, TS_CLIENT), renderClient(catalogue));
  return files;
}

async function run(args: string[], opts: ContractCommandOptions): Promise<number> {
  let parsed: CommandArgs<never, 'check', never>;
  try {
    parsed = parseCommandArgs({ switches: ['check'] }, args);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    opts.err(error.message);
    for (const line of USAGE) opts.err(line);
    return 2;
  }
  const check = parsed.switches.has('check');
  const rest = parsed.positionals;
  if (rest.length > 1) {
    for (const line of USAGE) opts.err(line);
    return 2;
  }
  const sources = opts.sources ?? (await appRouteSources(opts));
  const catalogue = await collectCatalogue(sources, opts.cwd);
  const files = contractFiles(catalogue, rest[0] ?? DEFAULT_CLIENT_FILE, opts.title);
  for (const [file, text] of [...(await appFiles(catalogue, opts)), ...(await pythonFiles(catalogue, opts))]) files.set(file, text);
  if (opts.configDocument) files.set(configFile(opts.config), await opts.configDocument({ cwd: opts.cwd, config: opts.config, python: opts.python }));
  const stale: string[] = [];
  for (const [file, text] of files) {
    const path = resolve(opts.cwd, file);
    if (check) {
      const current = (await exists(path)) ? await readFile(path, 'utf8') : undefined;
      if (current !== text) stale.push(relative(opts.cwd, path) || path);
      continue;
    }
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
    opts.out(`wrote ${relative(opts.cwd, path) || path}`);
  }
  if (!check) {
    opts.out(`${catalogue.entries.length} endpoints in ${catalogue.versions.length} versions`);
    return 0;
  }
  if (stale.length === 0) {
    opts.out('the API contract is current');
    return 0;
  }
  for (const file of stale) opts.err(`stale: ${file}. Run lw contract.`);
  return 1;
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const contractCommand = {
  name: 'contract',
  summary: 'Write the API clients, the OpenAPI documents, the schema snapshot, the apps, the config keys and the Python tables',
  needs: ['envFileDb', 'schemaSources', 'appsSections', 'configDocument'],
  async run(args: string[], opts: ContractCommandOptions): Promise<number> {
    try {
      return await run(args, opts);
    } catch (error) {
      if (!(error instanceof LaunchwrightError)) throw error;
      opts.err(`${error.code}: ${error.message}`);
      return 1;
    }
  },
};

export default contractCommand;
