// Writes the module table of the root README.md between its two markers.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { DOCS_URL } from './site-url.mts';
import { listModules, readModule, type ModuleSource } from './sources.mts';

const START = '<!-- lw-docs:modules:start -->';
const END = '<!-- lw-docs:modules:end -->';

function cell(text: string): string {
  return text.replace(/\|/g, '\\|');
}

function row(source: ModuleSource): string {
  const docs = `[docs](${DOCS_URL}reference/modules/${source.name})`;
  return `| [${source.name}](modules/${source.name}/) | ${cell(source.role)} | ${cell(source.summary)} | ${docs} |`;
}

export function renderModuleTable(sources: ModuleSource[]): string {
  const sorted = [...sources].sort((a, b) => a.name.localeCompare(b.name));
  return ['| Module | Role | What it gives | Docs |', '|---|---|---|---|', ...sorted.map(row)].join('\n');
}

function markerIndex(readme: string, marker: string): number {
  const index = readme.indexOf(marker);
  if (index < 0) throw new LaunchwrightError('docs.readme', `docs.readme: README.md has no ${marker.slice(4, -4)} marker`);
  return index;
}

export function spliceModuleTable(readme: string, table: string): string {
  const start = markerIndex(readme, START);
  const end = markerIndex(readme, END);
  if (end < start) throw new LaunchwrightError('docs.readme', 'docs.readme: lw-docs:modules:end comes before lw-docs:modules:start');
  return `${readme.slice(0, start + START.length)}\n${table}\n${readme.slice(end)}`;
}

// Writes README.md, or only compares in check mode. Returns the changed paths.
export async function syncReadme(root: string, check: boolean): Promise<string[]> {
  const file = join(root, 'README.md');
  const current = readFileSync(file, 'utf8');
  const sources = await Promise.all(listModules(root).map((name) => readModule(root, name)));
  const next = spliceModuleTable(current, renderModuleTable(sources));
  if (next === current) return [];
  if (!check) writeFileSync(file, next);
  return ['README.md'];
}
