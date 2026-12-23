// The TS and Python config sections of a module agree. Each TS
// provider declares `config: { section, schema }`. The guard writes the JSON Schema of each zod
// schema with `sectionSchemaDocument`, and Python compares each settings model of a provider
// with it through `section_drift`. A key that Python reads and TS does not declare, or a key
// with two defaults, fails the guard. `PYTHON_ONLY` lists the keys that only Python reads.
// `strict_drift` fails a TS key that a strict Python model would refuse at boot.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { sectionSchemaDocument, sectionSchemaText } from '../../../../modules/config/ts/src/services/sections.mts';
import { ROOT } from '../../../repo/framework-config.mts';
import { MODULES, tsSections } from './support/ts-sections.mts';

const PYTHON = join(ROOT, '.venv', 'bin', 'python');
const PYTHON_ONLY_LINE = 'Python reads it and the TS section has no such key';

/** The keys that only the Python settings read, by section, each with the reason. */
const PYTHON_ONLY: Record<string, Record<string, string>> = {
  'ai-media': { imageEdit: 'the alias of the TS key image_edit, which Python reads by its field name' },
};

/** Lists each Python provider with a section and a settings model, and its drift from the TS schema. */
const DRIFT_CODE = `import importlib, inspect, json, pathlib, sys
from launchwright.config import section_drift, strict_drift
from launchwright.kernel import Provider
root, schemas = pathlib.Path(sys.argv[1]), json.loads(pathlib.Path(sys.argv[2]).read_text())["sections"]
out = {}
for provider in sorted(root.glob("*/py/src/launchwright/*/provider.py")):
    name = "launchwright." + provider.parent.name + ".provider"
    module = importlib.import_module(name)
    for value in vars(module).values():
        if not (inspect.isclass(value) and issubclass(value, Provider) and value.__module__ == name):
            continue
        if value.section is None or value.settings_model is None:
            continue
        schema = schemas.get(value.section)
        model = value.settings_model
        drift = None if schema is None else section_drift(schema, model) + strict_drift(schema, model)
        out[value.section + " " + value.settings_model.__name__] = drift
json.dump(out, sys.stdout)
`;

/**
 * The drift lines of each Python settings model, by `<section> <model>`. Null for a section that
 * no TS provider declares, such as the one of a Python-only module: the guard leaves it out.
 */
async function pythonDrift(): Promise<Record<string, string[] | null>> {
  const file = join(await tmpDir(), 'sections.json');
  writeFileSync(file, sectionSchemaText(sectionSchemaDocument(await tsSections())));
  const run = spawnSync(PYTHON, ['-I', '-c', DRIFT_CODE, MODULES, file], { cwd: ROOT, encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`python exited with ${run.status}: ${run.stderr}`);
  return JSON.parse(run.stdout) as Record<string, string[] | null>;
}

/** `<section>.<key>` of a drift line about a key that only Python reads, else undefined. */
function pythonOnly(model: string, line: string): string | undefined {
  return line.endsWith(PYTHON_ONLY_LINE) ? `${model.split(' ')[0]}.${line.split(':')[0]}` : undefined;
}

function registered(name: string | undefined): boolean {
  if (name === undefined) return false;
  const [section, key] = name.split('.') as [string, string];
  return PYTHON_ONLY[section]?.[key] !== undefined;
}

describe('config sections', () => {
  let drift: Record<string, string[] | null>;

  beforeAll(async () => {
    drift = await pythonDrift();
  });

  it('gives every Python settings model a TS section with the same keys and defaults', () => {
    const differ = Object.entries(drift).flatMap(([model, lines]) => (lines ?? []).filter((line) => !registered(pythonOnly(model, line))).map((line) => `${model}: ${line}`));
    expect(Object.values(drift).filter((lines) => lines !== null).length).toBeGreaterThan(10);
    expect(differ).toEqual([]);
  });

  it('keeps each Python-only key of the register in its Python model', () => {
    const reported = new Set(Object.entries(drift).flatMap(([model, lines]) => (lines ?? []).flatMap((line) => pythonOnly(model, line) ?? [])));
    const names = Object.entries(PYTHON_ONLY).flatMap(([section, keys]) => Object.keys(keys).map((key) => `${section}.${key}`));
    expect(names.filter((name) => !reported.has(name))).toEqual([]);
  });
});
