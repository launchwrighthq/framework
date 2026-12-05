// The role guard of `lw module check`: `role` and `surface` of module.toml against the folders,
// the `languages` list, the names that a surface package exports and the driver kinds.
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { pathKind } from '@launchwrighthq/kernel/fs';
import type { Finding } from '../commands/module-check.mts';
import type { ModuleManifest, ModuleRole } from '../registry.mts';

export const ROLES: readonly ModuleRole[] = ['shared', 'ts', 'py'];
type Language = 'ts' | 'py';
interface Surface {
  ts?: string[];
  py?: string[];
}

function other(language: Language): Language {
  return language === 'ts' ? 'py' : 'ts';
}

function nameList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string' && v !== '');
}

/** The `[surface]` table, or a message that says why it is not valid. */
function readSurface(module: string, raw: unknown): Surface | string {
  if (raw === undefined) return {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return `module ${module}: [surface] must be a table of "ts" and "py" name lists`;
  for (const [key, value] of Object.entries(raw)) {
    if (key !== 'ts' && key !== 'py') return `module ${module}: [surface] key ${key} is not "ts" or "py"`;
    if (!nameList(value)) return `module ${module}: surface.${key} must be a list of exported names`;
  }
  return raw as Surface;
}

function invalid(message: string): Finding {
  return { file: 'module.toml', rule: 'module.role.invalid', message };
}

/** The languages that `role` and `surface` give, in the order of module.toml. */
function expectedLanguages(role: ModuleRole, surface: Surface): Language[] {
  if (role === 'shared') return ['ts', 'py'];
  return role === 'ts' ? (surface.py ? ['ts', 'py'] : ['ts']) : surface.ts ? ['ts', 'py'] : ['py'];
}

function checkLanguages(module: string, manifest: ModuleManifest, role: ModuleRole, surface: Surface): Finding[] {
  const findings: Finding[] = [];
  const own = role === 'shared' ? null : role;
  if (role === 'shared' && (surface.ts || surface.py)) {
    findings.push({ file: 'module.toml', rule: 'module.role.languages', message: `module ${module}: role "shared" has a [surface]; both languages are full, so delete [surface]` });
  }
  if (own !== null && surface[own]) {
    findings.push({ file: 'module.toml', rule: 'module.role.languages', message: `module ${module}: role "${own}" has surface.${own}; a surface is in the other language, so delete surface.${own}` });
  }
  const want = expectedLanguages(role, surface);
  const have = manifest.languages ?? [];
  if ([...have].sort().join(',') !== [...want].sort().join(',')) {
    findings.push({
      file: 'module.toml',
      rule: 'module.role.languages',
      message: `module ${module}: languages = ${JSON.stringify(have)} disagrees with role "${role}"${own !== null && surface[other(own)] ? ` and surface.${other(own)}` : ''}; set languages = ${JSON.stringify(want)}`,
    });
  }
  return findings;
}

async function checkRuntime(dir: string, module: string, role: ModuleRole, surface: Surface): Promise<Finding[]> {
  if (role === 'shared') return [];
  const foreign = other(role);
  if ((await pathKind(join(dir, foreign))) !== 'dir' || surface[foreign]) return [];
  return [{
    file: `${foreign}/`,
    rule: 'module.role.runtime',
    message: `module ${module}: role "${role}" has a ${foreign}/ folder and no surface.${foreign}; delete ${foreign}/, or list its names in [surface] ${foreign} = [...]`,
  }];
}

/** The names of `__all__`, else the public top-level names of a Python file. */
export function pythonExports(text: string): string[] {
  const all = /^__all__\s*(?::[^=]*)?=\s*[[(]([\s\S]*?)[\])]/m.exec(text);
  if (all) return [...all[1]!.matchAll(/["']([^"']+)["']/g)].map((m) => m[1]!);
  const names = new Set<string>();
  for (const m of text.matchAll(/^(?:async\s+)?(?:def|class)\s+([A-Za-z_]\w*)|^([A-Za-z_]\w*)\s*(?::[^=\n]*)?=(?!=)/gm)) names.add((m[1] ?? m[2])!);
  for (const m of text.matchAll(/^from\s+\S+\s+import\s+(\([\s\S]*?\)|[^\n]+)/gm)) {
    for (const item of m[1]!.replace(/[()]/g, '').split(',')) {
      const parts = item.trim().split(/\s+as\s+/);
      const name = (parts[1] ?? parts[0])!.trim();
      if (name !== '' && name !== '*') names.add(name);
    }
  }
  return [...names].filter((n) => !n.startsWith('_'));
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
}

/** The names and the `export *` specifiers of one TS file. */
export function tsExports(text: string): { names: string[]; star: string[] } {
  const code = stripComments(text);
  const names: string[] = [];
  const star: string[] = [];
  const decl = /^\s*export\s+(?:declare\s+)?(?:default\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|interface|type|enum|namespace)\s+([A-Za-z_$][\w$]*)/gm;
  for (const m of code.matchAll(decl)) names.push(/export\s+(?:declare\s+)?default\s/.test(m[0]) ? 'default' : m[1]!);
  if (/^\s*export\s+default\s+(?!(?:abstract\s+)?(?:async\s+)?(?:function|class)\s+[A-Za-z_$])/m.test(code)) names.push('default');
  for (const m of code.matchAll(/^\s*export\s+(?:type\s+)?\{([^}]*)\}/gm)) {
    for (const item of m[1]!.split(',')) {
      const parts = item.trim().replace(/^type\s+/, '').split(/\s+as\s+/);
      const name = (parts[1] ?? parts[0])!.trim();
      if (name !== '') names.push(name);
    }
  }
  for (const m of code.matchAll(/^\s*export\s+(?:type\s+)?\*\s+as\s+([A-Za-z_$][\w$]*)\s+from/gm)) names.push(m[1]!);
  for (const m of code.matchAll(/^\s*export\s+(?:type\s+)?\*\s+from\s+['"]([^'"]+)['"]/gm)) star.push(m[1]!);
  return { names, star };
}

async function resolveTs(from: string, specifier: string): Promise<string | null> {
  const base = join(dirname(from), specifier);
  for (const path of [base, `${base}.mts`, `${base}.ts`, `${base}.tsx`, join(base, 'index.mts')]) {
    if ((await pathKind(path)) === 'file') return path;
  }
  return null;
}

/** The files that the `exports` map of `ts/package.json` names, else `src/index.mts`. */
async function tsEntryFiles(tsDir: string): Promise<string[]> {
  const pkgPath = join(tsDir, 'package.json');
  if ((await pathKind(pkgPath)) !== 'file') return [join(tsDir, 'src', 'index.mts')];
  const pkg = JSON.parse(await readFile(pkgPath, 'utf8')) as { exports?: unknown };
  const leaves: string[] = [];
  const walk = (value: unknown): void => {
    if (typeof value === 'string') leaves.push(value);
    else if (typeof value === 'object' && value !== null) for (const v of Object.values(value)) walk(v);
  };
  walk(pkg.exports ?? './src/index.mts');
  return [...new Set(leaves.filter((l) => /\.(m?[jt]sx?)$/.test(l)).map((l) => join(tsDir, l)))];
}

async function checkTsSurface(dir: string, module: string, allowed: Set<string>): Promise<Finding[]> {
  const findings: Finding[] = [];
  const seen = new Set<string>();
  const visit = async (file: string, entry: string): Promise<void> => {
    if (seen.has(file)) return;
    seen.add(file);
    const rel = relative(dir, file).split('\\').join('/');
    if ((await pathKind(file)) !== 'file') {
      findings.push({ file: rel, rule: 'module.surface.export', message: `module ${module}: export entry ${rel} is missing; fix the exports of ts/package.json` });
      return;
    }
    const { names, star } = tsExports(await readFile(file, 'utf8'));
    for (const name of names.filter((n) => !allowed.has(n))) {
      findings.push({ file: rel, rule: 'module.surface.export', message: `module ${module}: ${entry} exports ${name}, which surface.ts does not list; add it to [surface] ts or stop exporting it` });
    }
    for (const specifier of star) {
      const target = specifier.startsWith('.') ? await resolveTs(file, specifier) : null;
      if (target === null) findings.push({ file: rel, rule: 'module.surface.export', message: `module ${module}: export * from ${specifier} cannot be read; export the names one by one` });
      else await visit(target, entry);
    }
  };
  for (const file of await tsEntryFiles(join(dir, 'ts'))) await visit(file, relative(dir, file).split('\\').join('/'));
  return findings;
}

async function checkPySurface(dir: string, module: string, allowed: Set<string>): Promise<Finding[]> {
  const rel = `py/src/launchwright/${module.replaceAll('-', '_')}/__init__.py`;
  if ((await pathKind(join(dir, rel))) !== 'file') return [];
  return pythonExports(await readFile(join(dir, rel), 'utf8'))
    .filter((name) => !allowed.has(name))
    .map((name) => ({ file: rel, rule: 'module.surface.export', message: `module ${module}: ${rel} exports ${name}, which surface.py does not list; add it to [surface] py or stop exporting it` }));
}

/** The driver kind folders of one language: `<kind>` and `<submodule>/<kind>`. */
async function driverKinds(srcDir: string, submodules: string[]): Promise<string[]> {
  const kinds: string[] = [];
  for (const prefix of ['', ...submodules]) {
    const drivers = join(srcDir, prefix, 'drivers');
    if ((await pathKind(drivers)) !== 'dir') continue;
    for (const entry of await readdir(drivers, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === '__pycache__') continue;
      kinds.push(prefix === '' ? entry.name : `${prefix}/${entry.name}`);
    }
  }
  return kinds;
}

/** One key for a kind in both languages: `second-factor`, `second_factor` and `secondFactor` match. */
function kindKey(kind: string): string {
  return kind.replace(/[-_]/g, '').toLowerCase();
}

async function checkSharedDrivers(dir: string, module: string, manifest: ModuleManifest): Promise<Finding[]> {
  const submodules = Object.keys(manifest.submodules ?? {});
  const kinds = {
    ts: await driverKinds(join(dir, 'ts', 'src'), submodules),
    py: await driverKinds(join(dir, 'py', 'src', 'launchwright', module.replaceAll('-', '_')), submodules),
  };
  const listed = ((manifest as unknown as Record<string, unknown>)['runtime-only'] ?? {}) as Record<string, unknown>;
  const findings: Finding[] = [];
  for (const language of ['ts', 'py'] as const) {
    const others = new Set(kinds[other(language)].map(kindKey));
    for (const kind of kinds[language].filter((k) => !others.has(kindKey(k)))) {
      const reason = listed[kind];
      if (typeof reason === 'string' && reason.trim() !== '') continue;
      findings.push({
        file: 'module.toml',
        rule: 'module.shared.driver',
        message: `module ${module}: driver kind ${kind} is in ${language} only; add it to the ${other(language)} side, or list it in [runtime-only] as ${kind} = "<why only ${language} runs it>"`,
      });
    }
  }
  return findings;
}

/** The findings of the role guard for the module folder `dir`. */
export async function checkRoles(dir: string, manifest: ModuleManifest): Promise<Finding[]> {
  const module = manifest.name;
  const role = manifest.role as unknown;
  if (typeof role !== 'string' || !(ROLES as readonly string[]).includes(role)) {
    const found = role === undefined ? 'no role' : `role ${JSON.stringify(role)}`;
    return [invalid(`module ${module}: module.toml has ${found}; set role = "shared", "ts" or "py"`)];
  }
  const surface = readSurface(module, manifest.surface);
  if (typeof surface === 'string') return [invalid(surface)];
  const valid = role as ModuleRole;
  const findings = [...checkLanguages(module, manifest, valid, surface), ...(await checkRuntime(dir, module, valid, surface))];
  if (valid === 'ts' && surface.py) findings.push(...(await checkPySurface(dir, module, new Set(surface.py))));
  if (valid === 'py' && surface.ts) findings.push(...(await checkTsSurface(dir, module, new Set(surface.ts))));
  if (valid === 'shared') findings.push(...(await checkSharedDrivers(dir, module, manifest)));
  return findings;
}
