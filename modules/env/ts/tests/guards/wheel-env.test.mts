// The wheel of each Python module package carries the module env.toml, so `module_env_file` of
// launchwright.env finds it next to `__init__.py` in an installed project.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'smol-toml';
import { describe, expect, it } from 'vitest';

const MODULES = join(import.meta.dirname, '..', '..', '..', '..');

interface Pyproject {
  tool?: { hatch?: { build?: { targets?: { wheel?: { 'force-include'?: Record<string, string> } } } } };
}

/** The modules with an env.toml and a Python package. */
const PYTHON_MODULES = readdirSync(MODULES, { withFileTypes: true })
  .filter((e) => e.isDirectory() && existsSync(join(MODULES, e.name, 'env.toml')) && existsSync(join(MODULES, e.name, 'py', 'pyproject.toml')))
  .map((e) => e.name)
  .sort();

describe('module wheels', () => {
  it('include the env.toml of each module that has a Python package', () => {
    expect(PYTHON_MODULES.length).toBeGreaterThan(0);
    const missing = PYTHON_MODULES.filter((m) => {
      const doc = parse(readFileSync(join(MODULES, m, 'py', 'pyproject.toml'), 'utf8')) as Pyproject;
      const included = doc.tool?.hatch?.build?.targets?.wheel?.['force-include'] ?? {};
      return included['../env.toml'] !== `launchwright/${m.replaceAll('-', '_')}/env.toml`;
    });
    expect(missing).toEqual([]);
  });
});
