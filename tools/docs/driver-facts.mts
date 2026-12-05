// Finds the contract suite, the contract tests and the manager of a driver kind.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export interface Suite {
  name: string;
  file: string;
  call: boolean;
}

export interface KindFacts {
  suite: { ts: Suite | null; py: Suite | null };
  runsIn: { ts: string[]; py: string[] };
  manager: { ts: string[]; py: string[] };
}

type Language = 'ts' | 'py';

const EXTENSION: Record<Language, string> = { ts: '.mts', py: '.py' };
const SKIP = new Set(['node_modules', '__pycache__', '.venv', 'dist']);

const squash = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/g, '');

// Every file of a module folder, as paths that start with `prefix`.
export function moduleFiles(dir: string, prefix: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => !SKIP.has(entry.name))
    .flatMap((entry) => (entry.isDirectory() ? moduleFiles(join(dir, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`]));
}

const SUITE_PATTERN: Record<Language, RegExp> = {
  ts: /^export (?:const|(async )?function) (\w+)/gm,
  py: /^(?:([A-Z][A-Z0-9_]*)\s*[:=]|def (\w+)\()/gm,
};

function suitesIn(language: Language, file: string, text: string): Suite[] {
  return [...text.matchAll(SUITE_PATTERN[language])].map((match) => ({
    name: (language === 'ts' ? match[2] : (match[1] ?? match[2])) ?? '',
    file,
    call: language === 'ts' ? match[0].includes('function') : match[2] !== undefined,
  }));
}

function inSide(file: string, language: Language, folder: RegExp): boolean {
  return file.endsWith(EXTENSION[language]) && new RegExp(`/${language}/${folder.source}`).test(file);
}

// `<kind>Contract` (or `<kind>Suite` in TS) names the suite. A single `<prefix><Kind>Contract`,
// such as `rateStoreContract` of the kind `store`, names it when no exact name exists.
function findSuite(language: Language, files: string[], read: (path: string) => string, kind: string): Suite | null {
  const suites = files.filter((f) => inSide(f, language, /src\/(.+\/)?testing\//)).flatMap((f) => suitesIn(language, f, read(f)));
  const names = [`${squash(kind)}contract`, ...(language === 'ts' ? [`${squash(kind)}suite`] : [])];
  const exact = suites.find((suite) => names.includes(squash(suite.name)));
  if (exact !== undefined) return exact;
  const near = suites.filter((suite) => squash(suite.name).endsWith(`${squash(kind)}contract`));
  return near.length === 1 ? (near[0] ?? null) : null;
}

function runsIn(language: Language, files: string[], read: (path: string) => string, suite: Suite | null): string[] {
  if (suite === null) return [];
  const used = new RegExp(`\\b${suite.name}\\b`);
  return files.filter((f) => inSide(f, language, /tests\/contract\//) && used.test(read(f))).sort();
}

function managers(language: Language, files: string[], read: (path: string) => string, iface: string): string[] {
  if (iface === '') return [];
  const pattern = language === 'ts' ? new RegExp(`class (\\w+) extends \\w*Manager<${iface}>`, 'g') : new RegExp(`^class (\\w+)\\(\\w*Manager\\[${iface}\\]\\)`, 'gm');
  const sources = files.filter((f) => inSide(f, language, /src\//));
  return [...new Set(sources.flatMap((f) => [...read(f).matchAll(pattern)].map((m) => m[1] ?? '')))].sort();
}

export function kindFacts(kind: string, interfaces: Record<Language, string>, files: string[], read: (path: string) => string): KindFacts {
  const sorted = [...files].sort();
  const ts = findSuite('ts', sorted, read, kind);
  const py = findSuite('py', sorted, read, kind);
  return {
    suite: { ts, py },
    runsIn: { ts: runsIn('ts', sorted, read, ts), py: runsIn('py', sorted, read, py) },
    manager: { ts: managers('ts', sorted, read, interfaces.ts), py: managers('py', sorted, read, interfaces.py || interfaces.ts) },
  };
}
