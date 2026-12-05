// `lw make:contract <kind>`: the cases file of a driver kind, the TS and
// Python suites that read it, and the contract test files that run the suites on the fake driver.
import { existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { addImports, camel, type GeneratedFile, makeError, pascal, readManifest, readSource, snake, upper } from './generated.mts';
import { shipNpmFixtures, shipWheelFixtures } from './ship-fixtures.mts';

const KIND = /^[a-z][a-zA-Z0-9-]*$/;

/** The module and the names of a driver kind. */
export interface ContractKind {
  /** The module folder from the root, for example `modules/mail`. */
  moduleDir: string;
  module: string;
  /** The full kind, for example `mail.transport`. */
  kind: string;
  /** The part after the module name, for example `transport`: the folder and file names. */
  short: string;
}

/**
 * Resolves `<module>.<kind>`, a module name (its own kind, such as `cache`), or a bare kind inside
 * `modules/<m>/` (`here` is the folder `lw` ran in).
 */
export function resolveKind(root: string, arg: string, here: string = root): ContractKind {
  const isModule = (m: string): boolean => existsSync(join(root, 'modules', m, 'module.toml'));
  const make = (module: string, kind: string, short: string): ContractKind => {
    if (!KIND.test(short)) throw makeError(`driver kind ${short} must start with a lower case letter and hold letters, digits and -`, { kind });
    const name = readManifest(join(root, 'modules', module)).name;
    return { moduleDir: `modules/${module}`, module: typeof name === 'string' ? name : module, kind, short };
  };
  const dot = arg.indexOf('.');
  if (dot > 0 && isModule(arg.slice(0, dot))) return make(arg.slice(0, dot), arg, arg.slice(dot + 1));
  if (dot < 0 && isModule(arg)) return make(arg, arg, arg);
  const inside = relative(root, here).split(sep);
  if (dot < 0 && inside[0] === 'modules' && inside[1] && isModule(inside[1])) return make(inside[1], `${inside[1]}.${arg}`, arg);
  throw makeError(`no module for the driver kind ${arg}; name it as <module>.<kind>, for example mail.transport`, { kind: arg });
}

/** The spec version constant of `drivers/<kind>/contract.mts`, and the driver type it exports. */
function tsContract(root: string, k: ContractKind): { constant: string; version: string; type: string | null } | null {
  const file = join(root, k.moduleDir, 'ts', 'src', 'drivers', k.short, 'contract.mts');
  if (!existsSync(file)) return null;
  const text = readSource(file);
  const version = /export\s+const\s+(\w*SPEC_VERSION)\s*(?::\s*string\s*)?=\s*['"]([^'"]+)['"]/.exec(text);
  if (version === null) return null;
  const type = `${pascal(k.short)}Driver`;
  return { constant: version[1] as string, version: version[2] as string, type: new RegExp(`export\\s+(type|interface)\\s+${type}\\b`).test(text) ? type : null };
}

function pyVersion(root: string, k: ContractKind, pkg: string): string | null {
  const file = join(root, k.moduleDir, 'py', 'src', 'launchwright', pkg, 'drivers', snake(k.short), 'contract.py');
  if (!existsSync(file)) return null;
  return /^\w*SPEC_VERSION\s*(?::\s*\w+\s*)?=\s*['"]([^'"]+)['"]/m.exec(readSource(file))?.[1] ?? null;
}

/** The files of `lw make:contract`. The cases file must be new; the suites join an existing `contract.mts` or `contract.py`. */
export function contractFiles(root: string, k: ContractKind): GeneratedFile[] {
  const pkg = k.module.replaceAll('-', '_');
  const ts = existsSync(join(root, k.moduleDir, 'ts', 'src'));
  const py = existsSync(join(root, k.moduleDir, 'py', 'src', 'launchwright', pkg));
  const contract = ts ? tsContract(root, k) : null;
  const version = contract?.version ?? pyVersion(root, k, pkg) ?? '1';
  const caseName = `states the first behaviour of every ${k.short} driver`;
  const casesPath = `fixtures/contract/${k.short}.cases.json`;
  const files: GeneratedFile[] = [
    { path: `${k.moduleDir}/${casesPath}`, text: `${JSON.stringify({ kind: k.kind, specVersion: version, cases: [{ name: caseName }] }, null, 2)}\n` },
  ];
  if (ts) files.push(tsSuite(k, contract, caseName, casesPath), tsBinding(k));
  if (py) files.push(pySuite(k, pkg, version, caseName), pyBinding(k, pkg));
  // The package manifests ship fixtures/contract; a missing manifest is not written.
  const npm = `${k.moduleDir}/ts/package.json`;
  if (ts && existsSync(join(root, npm))) files.push({ path: npm, text: '', existing: (current) => shipNpmFixtures(current, npm) });
  const wheel = `${k.moduleDir}/py/pyproject.toml`;
  if (py && existsSync(join(root, wheel))) files.push({ path: wheel, text: '', existing: (current) => shipWheelFixtures(current, pkg) });
  return files;
}

function tsSuite(k: ContractKind, contract: ReturnType<typeof tsContract>, caseName: string, casesPath: string): GeneratedFile {
  const versionName = `${upper(k.short)}_SPEC_VERSION`;
  const imports = ["import { moduleFixture } from '@launchwrighthq/kernel';", "import { defineContract } from '@launchwrighthq/kernel/testing';", "import { expect } from 'vitest';"];
  let head = `defineContract('${k.kind}', '${contract?.version ?? '1'}', [`;
  if (contract !== null) {
    const constant = contract.constant === versionName ? versionName : `${contract.constant} as ${versionName}`;
    const type = contract.type === null ? '' : `, type ${contract.type}`;
    imports.push(`import { ${constant}${type} } from '../drivers/${k.short}/contract.mts';`);
    head = `defineContract${contract.type === null ? '' : `<${contract.type}>`}('${k.kind}', ${versionName}, [`;
  }
  const body = [
    `/** The contract suite of the ${k.short} driver kind. Case names: ${casesPath}. */`,
    `export const ${camel(k.short)}Contract = ${head}`,
    '  {',
    `    name: '${caseName}',`,
    '    run(driver) {',
    `      expect(driver).toMatchObject({ result: 'replace with the first behaviour of every ${k.short} driver' });`,
    '    },',
    '  },',
    `], { casesFile: moduleFixture(import.meta.url, 'contract/${k.short}.cases.json') });`,
    '',
  ].join('\n');
  const suiteCall = new RegExp(`\\bdefineContract\\s*(?:<[^()]*?>)?\\s*\\(\\s*['"\`]${k.kind.replace(/\./g, '\\.')}['"\`]`);
  return {
    path: `${k.moduleDir}/ts/src/testing/contract.mts`,
    text: `${imports.join('\n')}\n\n${body}`,
    existing: (current) => (suiteCall.test(current) ? null : `${addImports(current, imports, 'ts').trimEnd()}\n\n${body}`),
  };
}

function tsBinding(k: ContractKind): GeneratedFile {
  const fake = `Fake${pascal(k.short)}Driver`;
  const suite = `${camel(k.short)}Contract`;
  return {
    path: `${k.moduleDir}/ts/tests/contract/${k.short}.test.mts`,
    existing: 'skip',
    text: [
      "import { runContract } from '@launchwrighthq/kernel/testing';",
      `import { ${fake} } from '../../src/drivers/${k.short}/fake.mts';`,
      `import { ${suite} } from '../../src/testing/contract.mts';`,
      '',
      `runContract(${suite}, () => new ${fake}());`,
      '',
    ].join('\n'),
  };
}

function pySuite(k: ContractKind, pkg: string, version: string, caseName: string): GeneratedFile {
  const cases = `CASES = module_fixture("launchwright.${pkg}", "contract")`;
  const fn = `_first_${snake(k.short)}`;
  const suite = `${upper(k.short)}_CONTRACT`;
  const body = [
    `def ${fn}(driver: Driver) -> None:`,
    '    assert {"driver": driver.name} == {',
    `        "result": "replace with the first behaviour of every ${k.short} driver"`,
    '    }',
    '',
    '',
    `${suite} = define_contract(`,
    `    "${k.kind}",`,
    `    "${version}",`,
    '    [',
    '        ContractCase[Driver](',
    `            "${caseName}", ${fn}`,
    '        )',
    '    ],',
    `    cases_file=CASES / "${k.short}.cases.json",`,
    ')',
    `"""The contract suite of the \`\`${k.short}\`\` driver kind (spec 2.12)."""`,
    '',
  ].join('\n');
  const imports = ['from launchwright.kernel import Driver, module_fixture', 'from launchwright.kernel.testing import ContractCase, define_contract'];
  const suiteCall = new RegExp(`\\bdefine_contract\\s*\\(\\s*(?:kind\\s*=\\s*)?['"]${k.kind.replace(/\./g, '\\.')}['"]`);
  const fresh = [
    `"""The contract suites of the driver kinds of ${k.module} (spec 2.12)."""`,
    '',
    imports[0],
    imports[1],
    '',
    cases,
    '',
    '',
    body,
  ].join('\n');
  return {
    path: `${k.moduleDir}/py/src/launchwright/${pkg}/testing/contract.py`,
    text: fresh,
    existing: (current) => {
      if (suiteCall.test(current)) return null;
      const head = /^CASES\s*=/m.test(current) ? '' : `${cases}\n\n\n`;
      return `${addImports(current, imports, 'py').trimEnd()}\n\n\n${head}${body}`;
    },
  };
}

function pyBinding(k: ContractKind, pkg: string): GeneratedFile {
  const fake = `Fake${pascal(k.short)}Driver`;
  const suite = `${upper(k.short)}_CONTRACT`;
  return {
    path: `${k.moduleDir}/py/tests/contract/test_${snake(k.short)}.py`,
    existing: 'skip',
    text: [
      `"""The ${k.short} contract on each driver of the kind.`,
      '',
      `Drivers: ${fake}.`,
      '"""',
      '',
      ...[
        'from launchwright.kernel.testing import contract_tests',
        `from launchwright.${pkg}.drivers.${snake(k.short)}.fake import ${fake}`,
        `from launchwright.${pkg}.testing.contract import ${suite}`,
      ].sort(),
      '',
      `test_fake = contract_tests(${suite}, ${fake})`,
      '',
    ].join('\n'),
  };
}
