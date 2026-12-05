// The contract suite entry check, part of `lw module check`: every driver of a kind
// runs in a contract suite run of its language. It reads the module files as text and runs no code.
import { basename, dirname, join } from 'node:path';
import { isFile, requireText, walkFiles } from './files.mts';

export interface SuiteFinding {
  /** The path relative to the module folder, with `/` separators. */
  file: string;
  rule: string;
  message: string;
}

const TS_DRIVER = /(?:^|\/)drivers\/([^/]+)\/([^/]+)\.mts$/;
const PY_DRIVER = /(?:^|\/)drivers\/([^/]+)\/([^/]+)\.py$/;
const TS_TEST = /\.test\.(mts|ts|tsx)$/;
/** `runContract(`, or a suite wrapper that a module exports for projects, such as `runTargetContract(`. */
const TS_RUN = /\brun\w*Contract\s*\(/;
const PY_TEST = /(?:^|\/)test_[^/]*\.py$/;
const TS_CLASS = /^export\s+(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/gm;
const TS_OTHER = /^export\s+(?:async\s+)?(?:function\*?|const|let)\s+([A-Za-z_$][\w$]*)/gm;
const PY_CLASS = /^class\s+([A-Za-z]\w*)/gm;
const PY_OTHER = /^(?:async\s+)?def\s+([a-z]\w*)/gm;
const TS_RELATIVE = /\bfrom\s*['"](\.{1,2}\/[^'"]+\.mts)['"]/g;
/** A block comment, or a line comment that does not follow `:` (a URL) or a quote. */
const TS_COMMENT = /\/\*[\s\S]*?\*\/|(?<![:'"`])\/\/.*$/gm;
/** A `#` comment line or a docstring line that opens and closes with `"""`. */
const PY_COMMENT = /^\s*(?:#.*|""".*""")$/gm;

/**
 * The texts of the files under `dirs` (relative to `root`) whose path matches `test` and whose text
 * matches `run`, without the comments that `comment` matches. With `follow`, a text also holds
 * each file that the run imports by a relative path, one level deep, except an `index.mts` barrel:
 * a helper such as `tests/worlds.mts` or a driver map often builds the driver of the run.
 */
async function runFiles(root: string, dirs: string[], test: RegExp, run: RegExp, comment: RegExp, follow: boolean): Promise<string[]> {
  const out: string[] = [];
  for (const dir of dirs) {
    for (const rel of (await walkFiles(join(root, dir))).filter((f) => test.test(f))) {
      const file = join(root, dir, rel);
      let text = (await requireText(file)).replace(comment, '');
      if (!run.test(text)) continue;
      if (follow) {
        for (const m of text.matchAll(TS_RELATIVE)) {
          const target = join(dirname(file), m[1] as string);
          if (basename(target) !== 'index.mts' && (await isFile(target))) text += `\n${(await requireText(target)).replace(comment, '')}`;
        }
      }
      out.push(text);
    }
  }
  return out;
}

/** The names that a test uses to reach the driver: its classes, else its other top-level names. */
function driverNames(text: string, classes: RegExp, other: RegExp): string[] {
  const named = [...text.matchAll(classes)].map((m) => m[1] as string);
  return named.length > 0 ? named : [...text.matchAll(other)].map((m) => m[1] as string);
}

function mentions(text: string, word: string): boolean {
  return new RegExp(`(?<![\\w$])${word.replaceAll('$', '\\$')}(?![\\w$])`).test(text);
}

/**
 * Contract suite entries. A TS contract suite run is a test file under `tests/` or
 * `ts/tests/` that calls `runContract` or a `run<Kind>Contract` wrapper. A Python one is a
 * `test_*.py` file under `py/tests/` or `tests/` that calls `contract_tests`. Each driver file
 * `drivers/<kind>/<name>` other than `contract` has an entry when a run of its language (with the
 * TS helpers it imports, see `runFiles`) imports it by path or names one of its exported classes
 * (else one of its exported functions and constants).
 */
export async function checkDriverSuites(dir: string, pyPackage: string): Promise<SuiteFinding[]> {
  const findings: SuiteFinding[] = [];
  const sides = [
    {
      src: 'ts/src',
      driver: TS_DRIVER,
      runs: () => runFiles(dir, ['tests', 'ts/tests'], TS_TEST, TS_RUN, TS_COMMENT, true),
      path: (kind: string, name: string) => `drivers/${kind}/${name}`,
      names: (text: string) => driverNames(text, TS_CLASS, TS_OTHER),
      skip: new Set(['contract']),
      runner: 'a runContract call in tests/',
    },
    {
      src: `py/src/${pyPackage}`,
      driver: PY_DRIVER,
      runs: () => runFiles(dir, ['py/tests', 'tests'], PY_TEST, /\bcontract_tests\s*\(/, PY_COMMENT, false),
      path: (kind: string, name: string) => `drivers.${kind}.${name}`,
      names: (text: string) => driverNames(text, PY_CLASS, PY_OTHER),
      skip: new Set(['contract', '__init__']),
      runner: 'a contract_tests call in py/tests/',
    },
  ];
  for (const side of sides) {
    const drivers = (await walkFiles(join(dir, side.src))).flatMap((rel) => {
      const m = side.driver.exec(rel);
      return m && !side.skip.has(m[2] as string) ? [{ rel, kind: m[1] as string, name: m[2] as string }] : [];
    });
    if (drivers.length === 0) continue;
    const runs = await side.runs();
    for (const d of drivers) {
      const path = side.path(d.kind, d.name);
      const names = side.names(await requireText(join(dir, side.src, d.rel)));
      const found = runs.some((text) => text.includes(path) || names.some((n) => mentions(text, n)));
      if (!found) {
        findings.push({
          file: `${side.src}/${d.rel}`,
          rule: 'driver.suite',
          message: `driver ${d.name} of kind ${d.kind} has no contract suite entry; run it through ${side.runner}`,
        });
      }
    }
  }
  return findings;
}
