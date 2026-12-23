// The setup file reads the metadata of every file that only the Vitest main process loads. devbox
// selects a test file by its reads, so a file left out here changes the preset and runs no test.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const DIR = join(import.meta.dirname, '../../../../modules/testing/ts/src/vitest/services');
const read = (name: string): string => readFileSync(join(DIR, name), 'utf8');
const servicesOf = (name: string): string[] => [...read(name).matchAll(/^import (?!type).* from '\.\.\/\.\.\/services\/([^']+)';$/gm)].map((m) => m[1] as string);

describe('the setup file of the guards', () => {
  it('names each service of the preset and the reporter that no setup file imports', () => {
    const setup = new Set(['guards.mts', 'setup-dom.mts', 'setup-guards.mts', 'teardown.mts'].flatMap(servicesOf));
    const main = readdirSync(DIR).filter((name) => ['preset.mts', 'projects.mts', 'reporter.mts'].includes(name)).flatMap(servicesOf);
    const listed = /MAIN_SERVICES = \[([^\]]*)\]/.exec(read('setup-guards.mts'))?.[1] ?? '';
    expect(main).toContain('workers.mts');
    expect([...new Set(main)].filter((name) => !setup.has(name) && !listed.includes(`'${name}'`))).toEqual([]);
  });
});
