// A Python module imports only the module packages that its module.toml requires, through
// import-linter. The lint step of tools/repo/gate.sh runs the contracts on the tree; this guard
// proves them on a fixture with one planted import.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';
import { dependencyFindings, importContracts, lintImports, pyprojectFindings, pythonModules } from '../../../repo/import-contracts.mts';

const FIXTURE = join(ROOT, 'tools', 'fixtures', 'import-boundaries');

describe('importContracts', () => {
  it('forbids the module packages outside requires and the requires of each submodule', () => {
    const config = importContracts(pythonModules(FIXTURE));
    const section = config.split('\n\n').find((s) => s.startsWith('[importlinter:contract:plant-user]'))?.trimEnd();
    expect(section).toBe(
      [
        '[importlinter:contract:plant-user]',
        'name = launchwright.plant_user imports only the modules that module.toml requires',
        'type = forbidden',
        'source_modules =\n    launchwright.plant_user',
        'forbidden_modules =\n    launchwright.plant_spare',
        'allow_indirect_imports = True',
      ].join('\n'),
    );
  });
});

describe('pyprojectFindings', () => {
  const pyproject = [
    '[project]',
    'name = "launchwright-plant"',
    'dependencies = ["launchwright-kernel", "launchwright-db", "launchwright-cache", "httpx[socks]>=0.28"]',
    '[project.optional-dependencies]',
    'db = ["launchwright-db", "psycopg>=3.3"]',
    'socks = ["httpx[socks]>=0.28"]',
  ].join('\n');

  it('names an extra that repeats a main dependency and a sibling the package neither imports nor requires', () => {
    const sources = ['from launchwright.kernel import LaunchwrightError\n'];
    expect(pyprojectFindings('plant', pyproject, ['kernel', 'db'], sources)).toEqual([
      'plant: the extra db repeats the main dependencies launchwright-db',
      'plant: the extra socks repeats the main dependencies httpx',
      'plant: the dependency launchwright-cache is neither imported nor in requires of module.toml',
    ]);
  });

  it('accepts a sibling dependency that a source file imports', () => {
    const sources = ['    from launchwright.cache.services import CacheManager\n'];
    expect(pyprojectFindings('plant', pyproject, ['kernel', 'db'], sources).filter((f) => f.includes('launchwright-cache'))).toEqual([]);
  });
});

describe('dependencyFindings', () => {
  it('finds no duplicate extra and no unused sibling dependency in the module pyprojects', () => {
    expect(dependencyFindings(ROOT)).toEqual([]);
  });
});

describe('lintImports', () => {
  it('fails on the planted import and names the importer and the imported module', () => {
    const { status, output } = lintImports(FIXTURE);
    expect({ status, broken: output.includes('Contracts: 3 kept, 1 broken.'), chain: output.includes('launchwright.plant_user -> launchwright.plant_spare (l.4)') }).toEqual({
      status: 1,
      broken: true,
      chain: true,
    });
  });
});
