// The Python key export on the real `launchwright.config` package: a module in a temp folder
// declares keys with `config_key`, and the export prints them as config document entries.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { pythonConfigDocument } from '../../../src/index.mts';
import { venvPython } from '../../support/python.mts';

const KEYS = `from launchwright.config import ConfigRegistry, config_key

SHARE = config_key(
    "proxy.share.{provider}",
    {"type": "number", "minimum": 0, "maximum": 1},
    "The traffic share of one proxy provider",
    default=0.5,
    scopes=["account"],
    defaults={"proxy.share.webshare": 0.2},
    merge="max",
)
TIMEOUT = config_key("proxy.timeout_ms", {"type": "integer"}, "The proxy timeout", default=1000, scopes=["tenant"], restart=True)
ALL = [SHARE, TIMEOUT]
REGISTRY = ConfigRegistry([SHARE])
`;

const AGAIN = `from launchwright.config import config_key

TIMEOUT = config_key("proxy.timeout_ms", {"type": "integer"}, "Another timeout", default=5)
`;

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function project(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'lw-pykeys-'));
  dirs.push(dir);
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
  return dir;
}

describe('pythonConfigDocument', () => {
  it('prints each key and family that the Python modules declare', async () => {
    const cwd = await project({ 'lw_keys_fixture.py': KEYS });
    const doc = await pythonConfigDocument({ cwd, modules: ['lw_keys_fixture'], paths: ['.'], python: venvPython });
    expect(doc).toEqual({
      version: 1,
      entries: [
        {
          key: 'proxy.share.{provider}',
          module: 'proxy',
          scope: 'global',
          scopes: ['account'],
          schema: { type: 'number', minimum: 0, maximum: 1 },
          default: 0.5,
          summary: 'The traffic share of one proxy provider',
          defaults: { 'proxy.share.webshare': 0.2 },
          merge: 'max',
        },
        { key: 'proxy.timeout_ms', module: 'proxy', scope: 'tenant', schema: { type: 'integer' }, default: 1000, summary: 'The proxy timeout', restart: true },
      ],
    });
  });

  it('fails with config.python.export when two modules declare one key', async () => {
    const cwd = await project({ 'lw_keys_fixture.py': KEYS, 'lw_keys_again.py': AGAIN });
    const error = await pythonConfigDocument({ cwd, modules: ['lw_keys_fixture', 'lw_keys_again'], paths: ['.'], python: venvPython }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toMatchObject({ code: 'config.python.export' });
    expect(String((error as { cause?: Error }).cause?.message)).toContain('config.registry.duplicate: config key proxy.timeout_ms is declared twice');
  });
});
