// The import rules: private files of a domain module or a web feature, undeclared uses, foreign
// schema files and the aggregate Python tables file.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pyImports, tsImports } from '../imports.mts';
import { byName } from './manifest.mts';
import { type ProjectFiles, stripExtension, within } from './project-files.mts';
import { pyResolver } from './resolve-py.mts';
import { tsResolver } from './resolve-ts.mts';
import { isAggregatePyTarget, owners, type PythonTables, schemaOfPyTarget, schemaOfTsTarget } from './tables.mts';
import { type DomainFinding, type DomainModule, MANIFEST } from './types.mts';

export interface Feature {
  name: string;
  dir: string;
  entry: string;
}

const FEATURE_ENTRY = /^(apps\/[^/]+\/src\/features\/([^/]+))\/index\.tsx?$/;

/** The features of the web apps: each `src/features/<name>/` with an `index.ts` or `index.tsx`. */
export function listFeatures(files: ProjectFiles): Feature[] {
  const out: Feature[] = [];
  for (const file of files.ts) {
    const m = FEATURE_ENTRY.exec(file);
    if (m !== null) out.push({ name: m[2] as string, dir: m[1] as string, entry: file });
  }
  return out;
}

function isEntry(target: string, unit: { dir: string; entry: string }): boolean {
  return target === unit.entry || target === unit.dir || stripExtension(target) === stripExtension(unit.entry);
}

/** True for a file of `<host>/tests/<tier>/modules/<name>/`, the test mirror of module `m`. */
function inTestMirror(file: string, m: DomainModule): boolean {
  const prefix = `${m.host}/tests/`;
  if (!file.startsWith(prefix)) return false;
  const [, folder, name] = file.slice(prefix.length).split('/');
  return folder === 'modules' && name === m.name;
}

class ImportRules {
  readonly findings: DomainFinding[] = [];
  private readonly seen = new Set<string>();
  private readonly innermost: DomainModule[];
  private readonly owner: Map<string, DomainModule>;

  constructor(
    modules: DomainModule[],
    private readonly features: Feature[],
    private readonly pyTables: PythonTables | undefined,
  ) {
    const names = byName(modules);
    this.innermost = [...names.values()].sort((a, b) => b.dir.length - a.dir.length);
    this.owner = owners(modules);
  }

  private add(finding: DomainFinding): void {
    const key = JSON.stringify([finding.rule, finding.file, finding.target]);
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.findings.push(finding);
  }

  private moduleOf(file: string): DomainModule | undefined {
    return this.innermost.find((m) => within(file, m.dir));
  }

  check(from: string, target: string, language: 'ts' | 'py'): void {
    const own = this.moduleOf(from);
    const other = this.moduleOf(target);
    if (other !== undefined && other !== own) this.moduleRules(from, target, own, other);
    if (language === 'ts') this.featureRule(from, target);
    if (own === undefined) return;
    const schema = language === 'ts' ? schemaOfTsTarget(target) : schemaOfPyTarget(target, this.pyTables);
    if (schema !== undefined) this.tableRule(from, schema, own);
    if (language === 'py' && own.language === 'py' && this.pyTables !== undefined && isAggregatePyTarget(target, this.pyTables)) {
      this.add({ file: from, rule: 'domain.tables.aggregate', target, message: `imports the aggregate tables file ${target}; a domain module imports the file of each schema file from ${this.pyTables.dir}/` });
    }
  }

  private moduleRules(from: string, target: string, own: DomainModule | undefined, other: DomainModule): void {
    if (!isEntry(target, other) && !inTestMirror(from, other)) {
      this.add({ file: from, rule: 'domain.internal', target, message: `imports ${target}, a private file of module ${other.name}; import its entry file ${other.entry}` });
    }
    if (own !== undefined && !own.uses.includes(other.name)) {
      const line = `uses = [${[...own.uses, other.name].map((u) => JSON.stringify(u)).join(', ')}]`;
      this.add({ file: from, rule: 'domain.uses', target: other.name, message: `module ${own.name} imports module ${other.name}, which uses does not list; set this line in ${own.dir}/${MANIFEST}: ${line}` });
    }
  }

  private tableRule(from: string, schema: string, own: DomainModule): void {
    const owner = this.owner.get(schema);
    if (owner === undefined || owner === own || own.reads.includes(owner.name)) return;
    this.add({
      file: from,
      rule: 'domain.table',
      target: schema,
      message: `module ${own.name} imports schema file ${schema}, which module ${owner.name} owns; call a function of ${owner.entry}, or add "${owner.name}" to reads in ${own.dir}/${MANIFEST}`,
    });
  }

  private featureRule(from: string, target: string): void {
    const feature = this.features.find((f) => within(target, f.dir));
    if (feature === undefined || within(from, feature.dir) || isEntry(target, feature)) return;
    this.add({ file: from, rule: 'feature.internal', target, message: `imports ${target}, a private file of feature ${feature.name}; import its entry file ${feature.entry}` });
  }
}

/** The findings of every import of every TS and Python file of the hosts. */
export async function importFindings(root: string, files: ProjectFiles, modules: DomainModule[], features: Feature[], pyTables: PythonTables | undefined): Promise<DomainFinding[]> {
  const rules = new ImportRules(modules, features, pyTables);
  const resolveTs = await tsResolver(root, files);
  for (const file of files.ts) {
    for (const specifier of tsImports(file, await readFile(join(root, file), 'utf8'))) {
      const target = resolveTs(file, specifier);
      if (target !== undefined) rules.check(file, target, 'ts');
    }
  }
  if (modules.some((m) => m.language === 'py')) {
    const resolvePy = pyResolver(files);
    for (const file of files.py) {
      for (const imp of pyImports(await readFile(join(root, file), 'utf8'))) for (const target of resolvePy(file, imp)) rules.check(file, target, 'py');
    }
  }
  return rules.findings;
}
