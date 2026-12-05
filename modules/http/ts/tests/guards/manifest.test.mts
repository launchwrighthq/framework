import { join } from 'node:path';
import { readManifest } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import * as http from '../../src/index.mts';

const MODULE = join(import.meta.dirname, '..', '..', '..');
const IMPORT_LINE = /^import \{ ([\w, ]+) \} from '@launchwrighthq\/http';$/;

describe('module.toml', () => {
  it('gives lw new a stub config that reads the forward targets of the env', async () => {
    const { contributes } = await readManifest(MODULE);
    const lines = contributes.stub_imports as string[];
    const names = lines.flatMap((line) => (IMPORT_LINE.exec(line)?.[1] ?? '').split(', '));
    expect(names).toEqual(['forwardTargets']);
    const exports = http as unknown as Record<string, unknown>;
    const targets = { 'admin.serve': 'http://127.0.0.1:4101' };
    const env = { [http.FORWARD_TARGETS_ENV]: JSON.stringify(targets) };
    // The config file of a new project evaluates this text with the imported names in scope.
    const options = new Function(...names, 'process', `return (${contributes.stub_config as string});`)(...names.map((n) => exports[n]), { env }) as unknown;
    expect(http.httpConfig.parse(options).forward.targets).toEqual(targets);
  });
});
