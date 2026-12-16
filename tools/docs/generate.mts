// Builds the reference pages from module sources and writes or checks them.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { CommandSpec } from '../../cli/src/registry.mts';
import { cliCommands, pythonScripts } from './commands.mts';
import { configTable } from './config-keys.mts';
import { driverKinds, type DriverKind } from './drivers.mts';
import { guideLink, type GuidePage } from './frontmatter.mts';
import { referenceSidebar, renderCliPage, renderDriverPage, renderModulePage } from './render.mts';
import { listModules, readModule } from './sources.mts';

export interface GenerateOptions {
  root: string;
  outDir: string;
  specs: CommandSpec[];
  guides: GuidePage[];
}

function guideLinks(guides: GuidePage[], module: string): string[] {
  return guides.filter((g) => g.sources.some((s) => s.startsWith(`modules/${module}/`))).map((g) => `[${g.title}](${guideLink(g.path)})`);
}

export async function generate(opts: GenerateOptions): Promise<{ files: Map<string, string>; errors: string[] }> {
  const files = new Map<string, string>();
  const errors: string[] = [];
  const names = listModules(opts.root);
  const sources = await Promise.all(names.map((name) => readModule(opts.root, name)));
  const allKinds: DriverKind[] = [];
  for (const source of sources) {
    const config = await configTable(source);
    errors.push(...config.errors);
    const kinds = driverKinds(source);
    allKinds.push(...kinds);
    files.set(`modules/${source.name}.md`, renderModulePage(source, config.rows, kinds, guideLinks(opts.guides, source.name)));
    for (const kind of kinds) files.set(`drivers/${kind.module}-${kind.kind}.md`, renderDriverPage(kind, config.rows.map((row) => row.path)));
  }
  const scripts = Object.fromEntries(names.map((name) => [name, pythonScripts(opts.root, name)]));
  const cli = cliCommands(sources, opts.specs, scripts);
  errors.push(...cli.errors);
  files.set('cli.md', renderCliPage(cli.groups));
  files.set('sidebar.json', `${JSON.stringify(referenceSidebar(names, allKinds), null, 2)}\n`);
  return { files, errors };
}

function existingFiles(dir: string, prefix = ''): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? existingFiles(join(dir, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`],
  );
}

function differs(outDir: string, path: string, content: string | Uint8Array): boolean {
  const file = join(outDir, path);
  if (!existsSync(file)) return true;
  return typeof content === 'string' ? readFileSync(file, 'utf8') !== content : !readFileSync(file).equals(content);
}

export function writeOrCheck(files: ReadonlyMap<string, string | Uint8Array>, outDir: string, check: boolean): { changed: string[] } {
  const changed = [...files].filter(([path, text]) => differs(outDir, path, text)).map(([path]) => path);
  const stale = existingFiles(outDir).filter((path) => !files.has(path));
  if (!check) {
    for (const path of changed) {
      mkdirSync(dirname(join(outDir, path)), { recursive: true });
      writeFileSync(join(outDir, path), files.get(path) as string | Uint8Array);
    }
    for (const path of stale) rmSync(join(outDir, path));
  }
  return { changed: [...changed, ...stale].sort() };
}

/** Writes one generated file, or only compares it in check mode. True when it differs. */
export function writeOrCheckFile(file: string, text: string, check: boolean): boolean {
  const changed = !existsSync(file) || readFileSync(file, 'utf8') !== text;
  if (changed && !check) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return changed;
}
