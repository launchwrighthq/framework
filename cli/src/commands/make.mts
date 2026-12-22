// `lw make:*`: generators that write a file in the folder and with the suffix of the project anatomy, so the
// standard is the default path. Project generators write under the project root;
// `make:module` and `make:driver` write under `modules/` of the framework repo.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { camel, pascal } from '@launchwrighthq/kernel/text';
import { contractFiles, type GeneratedFile, makeCommands, resolveKind, testFileFor, writeFiles } from '@launchwrighthq/testing/make';
import { configApps } from '../config-apps.mts';
import { isDir, isFile } from '../files.mts';
import { listDomains } from '../services/domains/index.mts';
import { statusProbeFiles } from '../services/status-probe-files.mts';
import { hasTenancy } from '../services/tenant-check.mts';
import { appDir, DEFAULT_LAYOUT, type Layout, layoutOf } from './check.mts';
import { FRAMEWORK_MARKER, PROJECT_MARKER, findFrameworkRoot, findProjectRoot, notFoundMessage } from '../project.mts';
import { CliError, type CliContext, type CommandSpec } from '../registry.mts';

const NAME = /^[a-z][a-z0-9-]*$/;
/** A page path: names joined by `/`, a part may be a `[param]`. */
const PAGE = /^(?:[a-z][a-z0-9-]*|\[[a-z][a-zA-Z0-9]*\])(?:\/(?:[a-z][a-z0-9-]*|\[[a-z][a-zA-Z0-9]*\]))*$/;

export { camel, pascal };

function checkName(kind: string, name: string | undefined, pattern = NAME): string {
  if (!name || !pattern.test(name)) throw new CliError(`${kind} name ${name ?? '(none)'} must be lower case letters, digits and -`);
  return name;
}

/** One file that a generator writes: the path relative to the root and the text. */
export interface Generated {
  path: string;
  text: string;
  /** Write only when the file is missing; never fail on it (shared contract and fake files). */
  optional?: boolean;
}

/** Writes the files under `root`. Throws CliError before any write when a required file exists. */
export async function writeGenerated(root: string, files: Generated[], out: (line: string) => void): Promise<void> {
  for (const f of files) {
    if (!f.optional && (await isFile(join(root, f.path)))) throw new CliError(`${f.path} exists; pick another name`);
  }
  for (const f of files) {
    const target = join(root, f.path);
    if (await isFile(target)) continue;
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, f.text);
    out(`wrote ${f.path}`);
  }
}

export function endpointFile(resource: string, src = DEFAULT_LAYOUT.api): Generated {
  const name = camel(resource);
  return {
    path: `${src}/http/${resource}.mts`,
    text: [
      "import { endpoint, z } from '@launchwrighthq/api';",
      '',
      `/** The endpoints of ${resource}. Add each one to a group in routes.mts. */`,
      `export const list${pascal(resource)} = endpoint({`,
      `  summary: 'List ${resource}',`,
      '  input: z.object({ page: z.number().int().min(1).default(1) }),',
      `  permission: '${name}.read',`,
      '  async handle({ input }) {',
      '    return { page: input.page, items: [] };',
      '  },',
      '});',
      '',
    ].join('\n'),
  };
}

/** A page file in `pages` (default: the client app, or the console app with `console`). */
export function pageFile(path: string, console: boolean, pages = DEFAULT_LAYOUT.pagesByApp[console ? 'console' : 'client'] as string): Generated {
  const component = pascal(path.split('/').map((p) => p.replace(/[[\]]/g, '')).join('-'));
  return {
    path: `${pages}/${path}.page.tsx`,
    text: [
      `/** The ${path} page${console ? ' of the console' : ''}. */`,
      `export default function ${component}() {`,
      `  return <main>${path}</main>;`,
      '}',
      '',
    ].join('\n'),
  };
}

export function jobFile(name: string, src = DEFAULT_LAYOUT.api): Generated {
  return {
    path: `${src}/jobs/${name}.job.mts`,
    text: [
      "import { z } from '@launchwrighthq/kernel';",
      "import { job } from '@launchwrighthq/queue';",
      '',
      `/** The ${name} job. Enqueue it with its kind; the payload must match the schema. */`,
      'export default job({',
      `  kind: 'app.${name}',`,
      '  schema: z.object({}),',
      '  async handle(_payload, ctx) {',
      `    ctx.log.info('app.${name}.done', {});`,
      '  },',
      '});',
      '',
    ].join('\n'),
  };
}

export function commandFile(name: string, src = DEFAULT_LAYOUT.api): Generated {
  return {
    path: `${src}/commands/${name}.command.mts`,
    text: [
      `/** \`lw ${name}\`: a command of this project. \`run\` returns the exit code. */`,
      'export default {',
      `  name: '${name}',`,
      `  summary: 'Run ${name}',`,
      '  async run(args: string[], opts: { cwd: string; out: (line: string) => void; err: (line: string) => void }): Promise<number> {',
      `    opts.out(\`${name} in \${opts.cwd} with \${args.length} arguments\`);`,
      '    return 0;',
      '  },',
      '};',
      '',
    ].join('\n'),
  };
}

/** The file of a new table. `options` goes into its `table()` call as it is. */
export function tableFile(area: string, options?: { tenant: boolean }): Generated {
  return {
    path: `packages/db/src/schema/${area}.mts`,
    text: [
      "import { col, table } from '@launchwrighthq/db';",
      '',
      `/** The ${area} table of the project. Run lw db diff after a change. */`,
      `export const ${camel(area)} = table('app', '${area.replaceAll('-', '_')}', {`,
      '  id: col.id(),',
      '  createdAt: col.createdAt(),',
      options === undefined ? '});' : `}, { tenant: ${options.tenant} });`,
      '',
    ].join('\n'),
  };
}

export function featureFile(name: string, src = DEFAULT_LAYOUT.api): Generated {
  return {
    path: `${src}/telegram/${name}.feature.mts`,
    text: [
      `/** The ${name} bot feature. The telegram module loads the default export. */`,
      'export default {',
      `  name: '${name}',`,
      '};',
      '',
    ].join('\n'),
  };
}

export function moduleFiles(name: string): Generated[] {
  const id = camel(name);
  return [
    {
      path: `modules/${name}/module.toml`,
      text: [`name = "${name}"`, `summary = "Describe what the ${name} module gives"`, 'requires = ["kernel"]', 'role = "ts"', 'languages = ["ts"]', '', '[contributes]', `providers = ["${id}Provider"]`, ''].join('\n'),
    },
    {
      path: `modules/${name}/README.md`,
      text: [`# ${name}`, '', `\`@launchwrighthq/${name}\`: what it gives, config keys, drivers, one example.`, '', '## Config keys', '', `Section \`${name}\`: none yet.`, ''].join('\n'),
    },
    {
      path: `modules/${name}/ts/package.json`,
      text: `${JSON.stringify(
        {
          name: `@launchwrighthq/${name}`,
          version: '0.1.0',
          type: 'module',
          exports: { '.': './src/index.mts' },
          scripts: { test: 'node --import tsx ../../../tools/repo/test.mts .', typecheck: 'tsc --noEmit -p .' },
          dependencies: { '@launchwrighthq/kernel': 'workspace:*' },
          devDependencies: { '@launchwrighthq/testing': 'workspace:*', '@types/node': '^22.19.0', typescript: '~6.0.3', vitest: '^5.1.0' },
        },
        null,
        2,
      )}\n`,
    },
    {
      path: `modules/${name}/ts/tsconfig.json`,
      text: `${JSON.stringify({ extends: '../../../tsconfig.base.json', compilerOptions: { noEmit: true }, include: ['src/**/*.mts', 'tests/**/*.mts', 'tests/**/*.tsx'] }, null, 2)}\n`,
    },
    {
      path: `modules/${name}/ts/src/index.mts`,
      text: [`// The public API of @launchwrighthq/${name}.`, `export { type ${pascal(name)}Config, ${id}Config } from './config.mts';`, `export { ${id}Provider } from './provider.mts';`, ''].join('\n'),
    },
    {
      path: `modules/${name}/ts/src/config.mts`,
      text: [
        "import { z } from '@launchwrighthq/kernel';",
        '',
        `/** Config section \`${name}\`. */`,
        `export const ${id}Config = z.object({});`,
        `export type ${pascal(name)}Config = z.infer<typeof ${id}Config>;`,
        '',
      ].join('\n'),
    },
    {
      path: `modules/${name}/ts/src/provider.mts`,
      text: [
        "import { provider } from '@launchwrighthq/kernel';",
        `import { ${id}Config } from './config.mts';`,
        '',
        `/** Validates config section \`${name}\` and binds the services of the module. */`,
        `export const ${id}Provider = provider({`,
        `  name: '${name}',`,
        "  requires: ['kernel'],",
        `  config: { section: '${name}', schema: ${id}Config },`,
        '  register: () => undefined,',
        '});',
        '',
      ].join('\n'),
    },
  ];
}

/** The host of a new domain module: its source root and its language. */
export interface DomainHost {
  /** The source root, relative to the project root: `apps/api/src` or `apps/ai/src/<pkg>`. */
  src: string;
  language: 'ts' | 'py';
}

/** The Python package folder of `<dir>/src`: the one folder there with `__init__.py`. */
async function pythonPackage(root: string, dir: string): Promise<string> {
  const src = join(root, dir, 'src');
  const found: string[] = [];
  if (await isDir(src)) {
    for (const entry of await readdir(src, { withFileTypes: true })) if (entry.isDirectory() && (await isFile(join(src, entry.name, '__init__.py')))) found.push(entry.name);
  }
  if (found.length !== 1) throw new CliError(`${dir}/src holds ${found.length} Python packages; a Python host needs exactly one folder with __init__.py there`);
  return `${dir}/src/${found[0]}`;
}

/**
 * The host of `lw make:domain`: the first node app, or `host`, which names an app of section
 * `apps`, an app or package folder, or a package of `packages/`. A web app holds no domain module.
 */
export async function domainHost(root: string, configText: string, layout: Layout, host: string | undefined): Promise<DomainHost> {
  if (host === undefined) return { src: layout.api, language: 'ts' };
  const apps = Object.entries(configApps(configText)).map(([name, a]) => ({ name, runtime: a.runtime, dir: appDir(name, a.path) }));
  const folder = posix.normalize(host.replaceAll('\\', '/')).replace(/(.)\/+$/, '$1');
  const app = apps.find((a) => a.name === host) ?? apps.find((a) => a.dir === folder);
  const dir = app?.dir ?? (folder.includes('/') ? folder : `packages/${folder}`);
  if (app?.runtime === 'web') throw new CliError(`${dir} is a web app; a web app groups its UI in src/features/<name>/, not in domain modules`);
  if (!(await isDir(join(root, dir)))) throw new CliError(`host ${host} is no app of section apps and no folder of the project`);
  const python = app?.runtime === 'python' || (app === undefined && !(await isFile(join(root, dir, 'package.json'))) && (await isFile(join(root, dir, 'pyproject.toml'))));
  return python ? { src: await pythonPackage(root, dir), language: 'py' } : { src: `${dir}/src`, language: 'ts' };
}

/**
 * The files of domain module `name` in `host`: `domain.toml`, the entry file and `services/`.
 * With `table`, the module owns that table file, written when missing.
 */
export function domainFiles(name: string, host: DomainHost, table: Generated | undefined): Generated[] {
  const dir = `${host.src}/modules/${name}`;
  const manifest = [`name = "${name}"`, `summary = "Describe the business area of ${name}."`, 'uses = []', `tables = [${table ? `"${name}"` : ''}]`, ''].join('\n');
  const files: Generated[] = [{ path: `${dir}/domain.toml`, text: manifest }];
  if (host.language === 'ts') {
    files.push(
      { path: `${dir}/index.mts`, text: [`// The public API of module ${name}. Other modules import only this file.`, 'export {};', ''].join('\n') },
      { path: `${dir}/services/.gitkeep`, text: '' },
    );
  } else {
    files.push(
      { path: `${dir}/__init__.py`, text: `"""The public API of module ${name}. Other modules import only this package."""\n` },
      { path: `${dir}/services/__init__.py`, text: `"""The private services of module ${name}."""\n` },
    );
  }
  if (table) files.push({ ...table, optional: true });
  return files;
}

const TENANT_OPTIONS: NonNullable<CommandSpec['options']> = [
  { flags: '--tenant', summary: 'the table belongs to tenants: write { tenant: true }' },
  { flags: '--shared', summary: 'all tenants share the table: write { tenant: false }' },
];

/** The tenant option of a new table. Throws CliError for both flags, and for neither in a project with module `tenancy`. */
function tenantOption(opts: Record<string, unknown>, configText: string): { tenant: boolean } | undefined {
  if (opts.tenant === true && opts.shared === true) throw new CliError('pass --tenant or --shared, not both');
  if (opts.tenant === true || opts.shared === true) return { tenant: opts.tenant === true };
  if (hasTenancy(configText)) throw new CliError('the project has module tenancy, so a new table needs --tenant (its rows belong to tenants) or --shared (all tenants share it)');
  return undefined;
}

/** The folder of the TS domain module `name`, for `--domain`. Throws CliError for an unknown or Python module. */
async function domainDir(root: string, name: string): Promise<string> {
  const found = (await listDomains(root)).find((m) => m.name === name);
  if (found === undefined) throw new CliError(`the project has no domain module ${name}; run lw make:domain ${name} first`);
  if (found.language !== 'ts') throw new CliError(`domain module ${name} is a Python module in ${found.dir}/; this generator writes TS files`);
  return found.dir;
}

/** The source folder of a kind generator: the module of `--domain`, else the node app. */
async function kindSource(root: string, opts: Record<string, unknown>, layout: Layout): Promise<string> {
  return typeof opts.domain === 'string' ? domainDir(root, checkName('domain module', opts.domain)) : layout.api;
}

/**
 * Runs a generator of the testing module. Its `testing.make` error (a file that exists, a bad
 * name) becomes a CliError, exit code 2.
 */
function generate(root: string, build: () => GeneratedFile[], hint: string): void {
  try {
    writeFiles(root, build(), printer(), hint);
  } catch (error) {
    if (error instanceof LaunchwrightError && error.code === 'testing.make') throw new CliError(error.message, { cause: error });
    throw error;
  }
}

export function driverFiles(module: string, kind: string, name: string): Generated[] {
  const base = `modules/${module}/ts/src/drivers/${kind}`;
  const iface = pascal(kind);
  return [
    {
      path: `${base}/contract.mts`,
      optional: true,
      text: [
        "import type { Driver } from '@launchwrighthq/kernel';",
        '',
        `/** The version of the ${kind} interface. A breaking change bumps it. */`,
        "export const SPEC_VERSION = '1';",
        '',
        `/** The ${kind} driver contract. Every ${kind} driver passes the contract suite. Add the methods of the kind here. */`,
        `export type ${iface}Driver = Driver;`,
        '',
      ].join('\n'),
    },
    {
      path: `${base}/fake.mts`,
      optional: true,
      text: [
        "import { BaseDriver } from '@launchwrighthq/kernel';",
        `import { SPEC_VERSION, type ${iface}Driver } from './contract.mts';`,
        '',
        `/** The in-memory ${kind} driver for tests. */`,
        `export class Fake${iface}Driver extends BaseDriver implements ${iface}Driver {`,
        '  constructor() {',
        "    super('fake', SPEC_VERSION, []);",
        '  }',
        '}',
        '',
      ].join('\n'),
    },
    {
      path: `${base}/${name}.mts`,
      text: [
        "import { BaseDriver } from '@launchwrighthq/kernel';",
        `import { SPEC_VERSION, type ${iface}Driver } from './contract.mts';`,
        '',
        `/** The ${name} ${kind} driver. It must pass the ${kind} contract suite. */`,
        `export class ${pascal(name)}${iface}Driver extends BaseDriver implements ${iface}Driver {`,
        '  constructor() {',
        `    super('${name}', SPEC_VERSION, []);`,
        '  }',
        '}',
        '',
      ].join('\n'),
    },
  ];
}

function printer(): (line: string) => void {
  return (line) => process.stdout.write(`${line}\n`);
}

type Build = (value: string, opts: Record<string, unknown>, layout: Layout, root: string, configText: string) => Generated[] | Promise<Generated[]>;

function projectGenerator(ctx: CliContext, name: string, summary: string, argName: string, build: Build, extra: CommandSpec['options'] = []): CommandSpec {
  return {
    name,
    summary,
    args: [{ name: argName, summary: `the ${argName}`, required: true }],
    ...(extra.length > 0 ? { options: extra } : {}),
    async run([value], opts) {
      const root = findProjectRoot(ctx.cwd);
      if (root === null) {
        process.stderr.write(`${notFoundMessage(PROJECT_MARKER, ctx.cwd)}\n`);
        return 2;
      }
      // The folders come from section apps of the config.
      const configText = await readFile(join(root, PROJECT_MARKER), 'utf8');
      await writeGenerated(root, await build(value ?? '', opts, layoutOf(configText), root, configText), printer());
      return 0;
    },
  };
}

/** The framework root for `make:module` and `make:driver`. Throws CliError outside the framework repo. */
function frameworkRoot(ctx: CliContext): string {
  const root = findFrameworkRoot(ctx.cwd);
  if (root === null) throw new CliError(`${notFoundMessage(FRAMEWORK_MARKER, ctx.cwd)}; make:module and make:driver work in the framework repo`);
  return root;
}

/** Generators that need the framework repo, not a project. */
export function frameworkMakeCommands(ctx: CliContext): CommandSpec[] {
  return [
    {
      name: 'make:module',
      summary: 'Write a new module under modules/: manifest, README, package, config, provider, and its test through make:test',
      args: [{ name: 'name', summary: 'the module name', required: true }],
      async run([name]) {
        const root = frameworkRoot(ctx);
        const value = checkName('module', name);
        if (await isDir(join(root, 'modules', value))) throw new CliError(`modules/${value} exists; pick another name`);
        await writeGenerated(root, moduleFiles(value), printer());
        generate(root, () => [testFileFor(root, `modules/${value}/ts/src/provider.mts`)], 'fill it in or remove it first');
        return 0;
      },
    },
    {
      name: 'make:driver',
      summary: 'Write a driver of a module and its contract suite run: drivers/<kind>/<name>.mts, contract.mts and fake.mts when missing, the contract cases and suite through make:contract, and the driver in the contract test',
      args: [
        { name: 'module', summary: 'the module folder under modules/', required: true },
        { name: 'kind', summary: 'the driver kind', required: true },
        { name: 'name', summary: 'the driver name', required: true },
      ],
      async run([module, kind, name]) {
        const root = frameworkRoot(ctx);
        const m = checkName('module', module);
        if (!(await isDir(join(root, 'modules', m, 'ts', 'src')))) throw new CliError(`modules/${m}/ts/src does not exist; run lw make:module ${m} first`);
        const k = checkName('driver kind', kind);
        const n = checkName('driver', name);
        await writeGenerated(root, driverFiles(m, k, n), printer());
        const cases = await isFile(join(root, 'modules', m, 'fixtures', 'contract', `${k}.cases.json`));
        // make:contract once per kind; then make:test --tier contract adds the driver to the contract test.
        generate(
          root,
          () => [...(cases ? [] : contractFiles(root, resolveKind(root, k === m ? m : `${m}.${k}`))), testFileFor(root, `modules/${m}/ts/src/drivers/${k}/${n}.mts`, 'contract')],
          'add the case to that file',
        );
        return 0;
      },
    },
  ];
}

/**
 * `lw make:test`, `lw make:contract` and `lw make:fixture` of the testing module. They run in a
 * project and in the framework repo; a source path resolves from the folder `lw` ran in.
 */
export function testingMakeCommands(ctx: CliContext): CommandSpec[] {
  return makeCommands.map((spec) => ({
    name: spec.name,
    summary: spec.summary,
    args: [{ name: 'args', summary: 'the arguments and options of the generator', variadic: true }],
    passthrough: true,
    async run(args: string[]): Promise<number> {
      const root = findProjectRoot(ctx.cwd) ?? findFrameworkRoot(ctx.cwd);
      if (root === null) {
        process.stderr.write(`${notFoundMessage(PROJECT_MARKER, ctx.cwd)}\n`);
        return 2;
      }
      return spec.run(args, { cwd: root, here: ctx.cwd, out: printer(), err: (line) => process.stderr.write(`${line}\n`) });
    },
  }));
}

/** The pages folder of web app `console` with `console`, else of web app `client`, else of the first web app. */
/** The folder of the status app `app`. Throws CliError when the config has no such app. */
function statusAppDir(configText: string, app: string): string {
  const own = configApps(configText)[app];
  if (own === undefined) throw new CliError(`the project has no app ${app}; add the status app with lw add app status --template status`);
  return appDir(app, own.path);
}

function webPages(layout: Layout, console: boolean): string {
  const pages = console ? layout.pagesByApp.console : (layout.pagesByApp.client ?? layout.pages[0]);
  if (pages === undefined) throw new CliError(`the project has no ${console ? 'console' : 'client'} web app; add one with lw add app <name> --runtime web`);
  return pages;
}

/**
 * Generators that write into a project. `<node app>` is the path of the first `node` app of section
 * `apps`, and `<web app console>` the path of the `web` app `console` (`layoutOf`).
 */
export function projectMakeCommands(ctx: CliContext): CommandSpec[] {
  const domain: NonNullable<CommandSpec['options']> = [{ flags: '--domain <name>', summary: 'write into the domain module <name> instead of the node app' }];
  return [
    projectGenerator(
      ctx,
      'make:domain',
      'Write a domain module: domain.toml, the entry file and services/ in <node app>/src/modules/<name>/, or in the host of --host',
      'name',
      async (v, o, l, root, text) => {
        const name = checkName('domain module', v);
        const clash = (await listDomains(root)).find((m) => m.name === name);
        if (clash !== undefined) throw new CliError(`a domain module ${name} exists in ${clash.dir}/; a module name is unique in the project`);
        const host = await domainHost(root, text, l, typeof o.host === 'string' ? o.host : undefined);
        if (host.language === 'py' && name.includes('-')) throw new CliError(`a Python module name is a package name; pick ${name} without -`);
        if (o.table === false || !(await isDir(join(root, 'packages/db/src/schema')))) return domainFiles(name, host, undefined);
        const kept = await isFile(join(root, tableFile(name).path));
        return domainFiles(name, host, tableFile(name, kept ? undefined : tenantOption(o, text)));
      },
      [
        { flags: '--host <app or package>', summary: 'the app or package that holds the module: an app name, an app folder or a package folder' },
        { flags: '--no-table', summary: 'write tables = [] and no schema file, for an area that owns no table' },
        ...TENANT_OPTIONS,
      ],
    ),
    projectGenerator(ctx, 'make:endpoint', 'Write <node app>/src/http/<resource>.mts with one endpoint, or into the module of --domain', 'resource', async (v, o, l, root) => [endpointFile(checkName('resource', v), await kindSource(root, o, l))], domain),
    projectGenerator(
      ctx,
      'make:page',
      'Write <web app client>/src/pages/<path>.page.tsx, or a console page with --console',
      'path',
      (v, o, l) => [pageFile(checkName('page', v, PAGE), o.console === true, webPages(l, o.console === true))],
      [{ flags: '--console', summary: 'write <web app console>/src/pages/<path>.page.tsx' }],
    ),
    projectGenerator(ctx, 'make:job', 'Write <node app>/src/jobs/<name>.job.mts with a default job() export, or into the module of --domain', 'name', async (v, o, l, root) => [jobFile(checkName('job', v), await kindSource(root, o, l))], domain),
    projectGenerator(ctx, 'make:command', 'Write <node app>/src/commands/<name>.command.mts, run as lw <name>, or into the module of --domain', 'name', async (v, o, l, root) => [commandFile(checkName('command', v), await kindSource(root, o, l))], domain),
    projectGenerator(ctx, 'make:table', 'Write packages/db/src/schema/<area>.mts with one product table', 'area', (v, o, _l, _root, text) => [tableFile(checkName('table', v), tenantOption(o, text))], TENANT_OPTIONS),
    projectGenerator(ctx, 'make:feature', 'Write <node app>/src/telegram/<name>.feature.mts, or into the module of --domain', 'name', async (v, o, l, root) => [featureFile(checkName('feature', v), await kindSource(root, o, l))], domain),
    projectGenerator(
      ctx,
      'make:status-probe',
      'Write <status app>/src/status/<name>.probe.mts, a unit test that runs the ops status contract suite on it, and fixtures/<name>/answers.json',
      'name',
      (v, o, _l, _root, text) => statusProbeFiles(checkName('status probe', v), statusAppDir(text, typeof o.app === 'string' ? o.app : 'status')),
      [{ flags: '--app <name>', summary: 'the status app (default status)' }],
    ),
  ];
}
