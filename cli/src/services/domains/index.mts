// The domain rules of `lw check`: domain modules found by domain.toml under apps/* and
// packages/*, and the features of the web apps. They read files as text and run no project code.
import { applyBaseline } from './baseline.mts';
import { cycleFindings } from './cycles.mts';
import { importFindings, listFeatures } from './import-rules.mts';
import { readManifests } from './manifest.mts';
import { readProjectFiles } from './project-files.mts';
import { ownerFindings, pythonTables, schemaFiles } from './tables.mts';
import type { DomainFinding, DomainModule, DomainResult } from './types.mts';

export type { DomainFinding, DomainModule, DomainResult } from './types.mts';
export { BASELINE } from './baseline.mts';

export async function listDomains(root: string): Promise<DomainModule[]> {
  const files = await readProjectFiles(root);
  return (await readManifests(root, files, schemaFiles(files))).modules;
}

function byPlace(a: DomainFinding, b: DomainFinding): number {
  return a.file.localeCompare(b.file) || a.rule.localeCompare(b.rule) || (a.target ?? '').localeCompare(b.target ?? '') || a.message.localeCompare(b.message);
}

/**
 * Runs every domain rule. With `writeBaseline`, the failing findings become the baseline and only
 * the warnings return. A project with no domain module and no feature skips the import scan.
 */
export async function checkDomains(root: string, opts: { writeBaseline: boolean }): Promise<DomainResult> {
  const files = await readProjectFiles(root);
  const schema = schemaFiles(files);
  const { modules, findings } = await readManifests(root, files, schema);
  const features = listFeatures(files);
  findings.push(...cycleFindings(modules), ...ownerFindings(modules, schema));
  if (modules.length > 0 || features.length > 0) {
    const pyTables = modules.some((m) => m.language === 'py') ? await pythonTables(root) : undefined;
    findings.push(...(await importFindings(root, files, modules, features, pyTables)));
  }
  const result = await applyBaseline(root, findings, opts.writeBaseline);
  result.findings.sort(byPlace);
  return result;
}
