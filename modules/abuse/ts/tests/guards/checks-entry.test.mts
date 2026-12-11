// The `checks` entry loads no file of db, cache, queue or http, and of the kernel only leaf
// subpaths, so an app outside the framework installs abuse without those peers. The guard builds
// the module graph of a one-line consumer with the compiler, type imports included, because a
// consumer `tsc` reads those files too.
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const PACKAGE_DIR = fileURLToPath(new URL('../..', import.meta.url));
const MODULES = join(PACKAGE_DIR, '..', '..');

const OPTIONS: ts.CompilerOptions = {
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  target: ts.ScriptTarget.ES2023,
  allowImportingTsExtensions: true,
  noEmit: true,
  noLib: true,
  skipLibCheck: true,
  types: [],
};

/** The files of a program whose one file imports `specifier`, relative to `modules/`, without `node_modules`. */
function graphOf(specifier: string): string[] {
  const fixture = join(PACKAGE_DIR, 'consumer.fixture.mts');
  const host = ts.createCompilerHost(OPTIONS);
  const text = `import * as entry from '${specifier}';\nexport const used = entry;\n`;
  const getSourceFile = host.getSourceFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  host.getSourceFile = (file, version, onError) => (file === fixture ? ts.createSourceFile(file, text, version) : getSourceFile(file, version, onError));
  host.fileExists = (file) => file === fixture || fileExists(file);
  return ts
    .createProgram([fixture], OPTIONS, host)
    .getSourceFiles()
    .map((f) => relative(MODULES, f.fileName))
    .filter((f) => f !== relative(MODULES, fixture) && !f.startsWith('..') && !f.includes('node_modules'))
    .sort();
}

const PEERS = ['cache', 'db', 'http', 'queue'];
const peerFiles = (files: string[]): string[] => files.filter((f) => PEERS.some((m) => f.startsWith(`${m}/`)));

describe('the checks entry of abuse', () => {
  it('loads the checks and six kernel leaf files only', () => {
    expect(graphOf('@launchwrighthq/abuse/checks')).toEqual([
      'abuse/ts/src/checks/index.mts',
      'abuse/ts/src/config.mts',
      'abuse/ts/src/drivers/captcha/contract.mts',
      'abuse/ts/src/drivers/captcha/fake.mts',
      'abuse/ts/src/drivers/captcha/hcaptcha.mts',
      'abuse/ts/src/drivers/captcha/turnstile.mts',
      'abuse/ts/src/services/agents.mts',
      'abuse/ts/src/services/disposable.mts',
      'abuse/ts/src/services/risk.mts',
      'abuse/ts/src/services/siteverify.mts',
      'kernel/ts/src/services/clock.mts',
      'kernel/ts/src/services/driver.mts',
      'kernel/ts/src/services/errors.mts',
      'kernel/ts/src/services/fetch.mts',
      'kernel/ts/src/services/ip.mts',
      'kernel/ts/src/services/zod-mode.mts',
    ]);
  });

  it('finds the files of a peer in a program that imports it', () => {
    expect(peerFiles(graphOf('@launchwrighthq/queue'))).toContain('queue/ts/src/index.mts');
  });

  it('keeps the peers out of the static graph of the package root', () => {
    expect(peerFiles(graphOf('@launchwrighthq/abuse'))).toEqual([]);
  });
});
