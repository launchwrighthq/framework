// The project files that `lw new` generates from the picked modules: `.env.example`
// from the `env` templates, `docker-compose.yml` from the `dev` services, and the harness
// registries through `lw harness sync`. The `ci` workflows are stubs, so `copyTree` writes them.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseDevConfig, pickServices, renderCompose } from '@launchwrighthq/dev';
import { loadEnvRegistry, renderTemplate, TEMPLATE_TOP } from '@launchwrighthq/env';
import { messageOf } from '@launchwrighthq/kernel';
import type { Catalogue } from './catalogue.mts';
import { isFile } from './files.mts';
import { installedModules, manifestDir, type InstalledModule } from './installed.mts';
import { importFile, importFrom } from './loader.mts';
import { CliError, providerSpecifiers, serverEntry } from './registry.mts';

/** A folder that holds the `module.toml` (and maybe `harness.toml`) of one module. */
export interface ModuleSource {
  name: string;
  dir: string;
}

type Out = (line: string) => void;

/** Writes `<root>/<file>` unless it exists. Returns true when it wrote. */
async function writeNew(root: string, file: string, text: string, out: Out): Promise<boolean> {
  const path = join(root, file);
  if (await isFile(path)) {
    out(`kept     ${file} (the project has its own copy)`);
    return false;
  }
  await writeFile(path, text);
  out(`wrote    ${file}`);
  return true;
}

/**
 * The master env template of the env.toml `files` of the project (default the project `env.toml`),
 * secrets blank, in the L1 to L7 layout. A listed file that does not exist is left out.
 */
async function envTemplate(root: string, files: string[] = ['env.toml']): Promise<string> {
  const paths: string[] = [];
  for (const f of files) if (await isFile(join(root, f))) paths.push(join(root, f));
  try {
    return renderTemplate(await loadEnvRegistry(paths.length > 0 ? paths : [join(root, 'env.toml')]), { secretsBlank: true });
  } catch (cause) {
    throw new CliError(`cannot write .env.example from env.toml: ${messageOf(cause)}`, { cause, exitCode: 1 });
  }
}

/** `.env.example`: the master env template of the project `env.toml`, secrets blank. */
export async function writeEnvExample(root: string, out: Out): Promise<void> {
  await writeNew(root, '.env.example', await envTemplate(root), out);
}

/**
 * `.env.example` after `lw add` changed `env.toml`: the template again, so it holds the keys of the
 * new modules. A file that does not open with the generated top block (`TEMPLATE_TOP`) belongs to
 * the project and stays as it is.
 */
export async function updateEnvExample(root: string, out: Out, files?: string[]): Promise<void> {
  const file = join(root, '.env.example');
  const current = (await isFile(file)) ? await readFile(file, 'utf8') : null;
  if (current !== null && !current.startsWith(TEMPLATE_TOP)) {
    out('kept     .env.example (the project wrote it; lw env template prints the keys of env.toml)');
    return;
  }
  const text = await envTemplate(root, files);
  if (current === text) return;
  await writeFile(file, text);
  out('updated  .env.example');
}

const COMPOSE_HEADER = '# Written by lw new from the picked drivers. The project owns this file; lw services writes .lw/compose.yml from dev.services.';

/**
 * `docker-compose.yml`: the local services of the picked modules and drivers, as `lw services`
 * picks them. `drivers` are the `kind=name` pairs of `lw new --drivers`. Writes nothing when no
 * service is needed.
 */
export async function writeCompose(root: string, name: string, modules: string[], drivers: Record<string, string>, out: Out): Promise<void> {
  const sections: Record<string, unknown> = Object.fromEntries(modules.map((m) => [m, {}]));
  // A driver pair such as cache=redis picks the redis service, as a section `driver` does.
  for (const [kind, driver] of Object.entries(drivers)) sections[`driver:${kind}`] = { driver };
  const services = pickServices(sections, parseDevConfig(sections));
  if (services.length === 0) return;
  const lines = renderCompose(name, services).split('\n');
  lines[0] = COMPOSE_HEADER;
  await writeNew(root, 'docker-compose.yml', lines.join('\n'), out);
}

/**
 * The module folders that `lw harness sync` reads: the manifest folder of each installed package,
 * else the catalogue folder of the module.
 */
export async function harnessSources(installed: InstalledModule[], catalogue?: Catalogue): Promise<ModuleSource[]> {
  const out: ModuleSource[] = [];
  for (const m of installed) {
    const dir = m.packageDir === null ? null : await manifestDir(m.packageDir);
    const fallback = catalogue?.modules.get(m.name)?.dir ?? null;
    if (dir !== null || fallback !== null) out.push({ name: m.name, dir: (dir ?? fallback) as string });
  }
  return out;
}

interface HarnessCommand {
  run(args: string[], opts: Record<string, unknown>): Promise<number>;
}

interface SectionSchema {
  safeParse(raw: unknown): { success: true; data: unknown } | { success: false; error: { issues: Array<{ path: PropertyKey[]; message: string }> } };
}

/**
 * Gives one config section with the defaults of its module, for `{{lw:<section>.<key>}}` in the
 * harness text: the provider of the module named like the section parses `sections[name]` with
 * its config schema. The provider comes from the installed package (its root, a default
 * submodule export or its `./server` export), else from the catalogue source. A section that no module parses gives its
 * raw value.
 */
export function sectionLoader(root: string, installed: InstalledModule[], sections: Record<string, unknown>, catalogue?: Catalogue): (name: string) => Promise<unknown> {
  return async (name) => {
    const mod = installed.find((m) => m.name === name);
    const fallback = catalogue?.modules.get(name)?.dir;
    const providers = mod?.manifest.contributes?.providers;
    if (mod === undefined || !Array.isArray(providers) || providers.length === 0) return sections[name];
    const specifiers = providerSpecifiers(mod.packageName, mod.manifest);
    const sourceDir = mod.packageDir ?? (fallback === undefined ? null : join(fallback, 'ts'));
    const server = sourceDir === null ? null : await serverEntry(sourceDir, mod.packageName);
    const load =
      mod.packageDir !== null
        ? [...specifiers.slice(0, 1), ...(server === null ? [] : [server.specifier]), ...specifiers.slice(1)].map((s) => () => importFrom(root, s))
        : fallback !== undefined
          ? specifiers
              .map((s) => join(fallback, 'ts', 'src', ...s.split('/').slice(2), 'index.mts'))
              .toSpliced(1, 0, ...(server === null ? [] : [server.file]))
              .map((file) => () => importFile(file))
          : [];
    for (const next of load) {
      const ns = await next();
      for (const provider of providers) {
        const config = (ns[String(provider)] as { config?: { section?: string; schema?: SectionSchema } } | undefined)?.config;
        if (config?.section !== name || config.schema === undefined) continue;
        const result = config.schema.safeParse(sections[name] ?? {});
        if (result.success) return result.data;
        const issue = result.error.issues[0];
        const key = [name, ...(issue?.path.map(String) ?? [])].join('.');
        throw new CliError(`config key ${key}: ${issue?.message ?? 'invalid'}`, { exitCode: 1 });
      }
    }
    return sections[name];
  };
}

/** The harness command file: the installed package, else the catalogue source, else null. */
async function harnessCommandFile(installed: InstalledModule[], catalogue: Catalogue): Promise<string | null> {
  const pkg = installed.find((m) => m.name === 'harness')?.packageDir ?? null;
  const candidates = [
    ...(pkg === null ? [] : [join(pkg, 'src', 'commands', 'harness.command.mts')]),
    ...[catalogue.modules.get('harness')?.dir].filter((d): d is string => d !== undefined).map((d) => join(d, 'ts', 'src', 'commands', 'harness.command.mts')),
  ];
  for (const file of candidates) if (await isFile(file)) return file;
  return null;
}

/**
 * Runs `lw harness sync` in the new project with the picked modules. Returns its exit code. When
 * neither the installed package nor the catalogue holds the harness command, it says to run the
 * sync after the install and returns 0.
 */
export async function syncHarness(root: string, catalogue: Catalogue, out: Out, err: Out): Promise<number> {
  const installed = await installedModules(root, catalogue);
  const file = await harnessCommandFile(installed, catalogue);
  if (file === null) {
    out('harness: run lw harness sync after the package install');
    return 0;
  }
  const ns = await importFile(file);
  const command = [ns.harnessCommand, ns.default].find((v): v is HarnessCommand => typeof (v as HarnessCommand | undefined)?.run === 'function');
  if (!command) throw new CliError(`${file} exports no harness command`, { exitCode: 1 });
  return command.run(['sync'], {
    cwd: root,
    out,
    err,
    config: {},
    modules: await harnessSources(installed, catalogue),
    section: sectionLoader(root, installed, {}, catalogue),
  });
}
