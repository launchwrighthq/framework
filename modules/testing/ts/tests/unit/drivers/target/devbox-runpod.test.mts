import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DevboxRunpodTarget } from '../../../../src/drivers/target/devbox-runpod.mts';
import { tmpDir } from '../../../../src/services/tmp-dir.mts';
import { scriptedExec } from '../../../support/scripted-exec.mts';

async function project(): Promise<string> {
  const root = await tmpDir();
  await mkdir(join(root, 'node_modules', '.bin'), { recursive: true });
  await writeFile(join(root, 'node_modules', '.bin', 'devbox'), '');
  return root;
}

function client() {
  return scriptedExec((_cmd, args) => (args[1] === 'version' ? { lines: ['devbox 4.15.0', 'protocol 4'] } : { lines: [] }));
}

describe('devbox-runpod target', () => {
  it('passes RunPod settings as environment variables', async () => {
    const root = await project();
    const exec = client();
    await new DevboxRunpodTarget({ cpus: 16, maxHourly: 1.5, idleSeconds: 7200, regions: ['EU-RO-1', 'EU-SE-1'] }, { exec }).run(['--all'], { cwd: root, onLine: () => undefined });
    expect(exec.calls[1]?.env).toMatchObject({
      DEVBOX_RUNPOD_CPUS: '16',
      DEVBOX_RUNPOD_MAX_HOURLY: '1.5',
      DEVBOX_RUNPOD_IDLE_SECONDS: '7200',
      DEVBOX_RUNPOD_REGIONS: 'EU-RO-1,EU-SE-1',
    });
  });
});
