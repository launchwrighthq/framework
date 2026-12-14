import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { statusAppCheck } from '../../../src/services/status-app-check.mts';
import { temp } from '../../support/cli.mts';

const CONFIG = "export default { modules: {}, apps: { api: { runtime: 'node', path: 'apps/api' }, status: { runtime: 'node', path: 'apps/status' } } };\n";

async function project(files: Record<string, string>): Promise<string> {
  const root = await temp();
  await writeFile(join(root, 'launchwright.config.ts'), CONFIG);
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(root, path, '..'), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}

describe('statusAppCheck', () => {
  it('warns when the api app loads opsStatusProvider and names the status app command', async () => {
    const root = await project({ 'apps/api/src/main.mts': "import { opsStatusProvider } from '@launchwrighthq/ops/status';\n" });
    const check = await statusAppCheck(root);
    expect(check.status).toBe('warn');
    expect(check.detail).toContain('apps/api/src/main.mts loads opsStatusProvider; it keeps working');
    expect(check.detail).toContain('lw add app status --template status');
  });

  it('passes when only the status app loads opsStatusProvider', async () => {
    const root = await project({ 'apps/status/src/main.mts': "import { opsStatusProvider } from '@launchwrighthq/ops/status';\n", 'apps/api/src/main.mts': '' });
    expect(await statusAppCheck(root)).toEqual({ name: 'status app', status: 'ok', detail: 'no app other than the status app loads opsStatusProvider' });
  });
});
