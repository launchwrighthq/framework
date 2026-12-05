import { resolve } from 'node:path';
import type { PythonRunner } from '@launchwrighthq/db';
import { describe, expect, it } from 'vitest';
import { type ConfigDocument, exportConfigDocument, PYTHON_KEYS_CODE, projectConfigDocument, pythonConfigDocument } from '../../../src/index.mts';
import { scopedRegistry } from '../../support/scoped.mts';

const CWD = '/project';

const pythonDoc: ConfigDocument = {
  version: 1,
  entries: [
    { key: 'gpu.batch_size', module: 'gpu', scope: 'global', schema: { type: 'integer' }, default: 8, summary: 'Images in one batch' },
    { key: 'gpu.limit.{model}', module: 'gpu', scope: 'tenant', scopes: ['account', 'tenant'], schema: { type: 'integer' }, default: 2, summary: 'Jobs per model' },
  ],
};

interface Call {
  code: string;
  input: unknown;
  cwd: string;
}

function fakePython(answer: string | Error): { run: PythonRunner; calls: Call[] } {
  const calls: Call[] = [];
  const run: PythonRunner = (code, input, cwd) => {
    calls.push({ code, input: JSON.parse(input) as unknown, cwd });
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  };
  return { run, calls };
}

const section = (extra: Record<string, unknown>) => ({ config: { config: extra } });

describe('projectConfigDocument', () => {
  it('merges the keys of the Python modules into the document of the TS registry', async () => {
    const python = fakePython(JSON.stringify(pythonDoc));
    const doc = await projectConfigDocument(scopedRegistry, { cwd: CWD, ...section({ pythonKeys: ['app.keys'], pythonPath: ['apps/ai/src'] }), python: python.run });
    expect(python.calls).toEqual([{ code: PYTHON_KEYS_CODE, input: { modules: ['app.keys'], paths: [resolve(CWD, 'apps/ai/src')] }, cwd: CWD }]);
    expect(doc.entries.map((e) => e.key)).toEqual(['gpu.batch_size', 'gpu.limit.{model}', 'proxy.region', 'proxy.share.{provider}', 'proxy.timeout_ms']);
    expect(doc.entries.find((e) => e.key === 'gpu.limit.{model}')).toEqual(pythonDoc.entries[1]);
  });

  it('runs no Python when config.pythonKeys is empty', async () => {
    const python = fakePython('not reached');
    expect(await projectConfigDocument(scopedRegistry, { cwd: CWD, python: python.run })).toEqual(exportConfigDocument(scopedRegistry));
    expect(python.calls).toEqual([]);
  });

  it('throws config.registry.duplicate for a key that TS and Python both declare', async () => {
    const twice: ConfigDocument = { version: 1, entries: [{ key: 'proxy.region', module: 'proxy', scope: 'global', schema: {}, summary: 'Again' }] };
    const python = fakePython(JSON.stringify(twice));
    await expect(projectConfigDocument(scopedRegistry, { cwd: CWD, ...section({ pythonKeys: ['app.keys'] }), python: python.run })).rejects.toMatchObject({
      code: 'config.registry.duplicate',
    });
  });

  it('throws config.section.invalid for a Python module name that is not dotted', async () => {
    await expect(projectConfigDocument(scopedRegistry, { cwd: CWD, ...section({ pythonKeys: ['app/keys.py'] }) })).rejects.toMatchObject({ code: 'config.section.invalid' });
  });
});

describe('pythonConfigDocument', () => {
  it('throws config.python.output for output that is not a config document', async () => {
    for (const answer of ['not json', '{"version": 2, "entries": []}']) {
      await expect(pythonConfigDocument({ cwd: CWD, modules: ['app.keys'], python: fakePython(answer).run })).rejects.toMatchObject({ code: 'config.python.output' });
    }
  });

  it('wraps a failed Python run in config.python.export with the cause', async () => {
    const cause = new Error('uv run python exited with 1');
    await expect(pythonConfigDocument({ cwd: CWD, modules: ['app.keys'], python: fakePython(cause).run })).rejects.toMatchObject({
      code: 'config.python.export',
      cause,
    });
  });
});
