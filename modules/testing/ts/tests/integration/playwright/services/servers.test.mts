import { request } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, onTestFinished } from 'vitest';
import { startServers } from '../../../../src/playwright/services/servers.mts';
import { tmpDir } from '../../../../src/services/tmp-dir.mts';

const APP = fileURLToPath(new URL('../../../support/e2e-app.mjs', import.meta.url));
const MIGRATIONS = fileURLToPath(new URL('../../../../../fixtures/e2e/migrations', import.meta.url));

function get(url: string): Promise<{ port: number; database: string; visits: number }> {
  return new Promise((resolve, reject) => {
    const req = request(url, { agent: false }, (res) => {
      let text = '';
      res.on('data', (chunk: Buffer) => (text += chunk.toString()));
      res.on('end', () => resolve(JSON.parse(text) as { port: number; database: string; visits: number }));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('startServers', () => {
  it('starts one app server per worker with its own database', async () => {
    const root = await tmpDir();
    const running = await startServers(
      { command: `node ${APP}`, migrations: MIGRATIONS },
      { workers: 2, root, configDir: join(root, 'config') },
    );
    onTestFinished(() => running.stop());
    expect(running.urls).toHaveLength(2);
    const one = await get(running.urls[0]!);
    const two = await get(running.urls[1]!);
    expect(one.port).not.toBe(two.port);
    expect(one.database).toMatch(/^lwt_[0-9a-f]{8}_[0-9a-f]{8}_w17$/);
    expect(two.database).toMatch(/_w18$/);
    // Each visit writes a row. With one shared database, the visit to the second server would count here too.
    expect((await get(running.urls[0]!)).visits).toBe(one.visits + 1);
  });

  it('stops the servers and frees their ports', async () => {
    const root = await tmpDir();
    const running = await startServers({ command: `node ${APP}`, migrations: MIGRATIONS }, { workers: 1, root, configDir: join(root, 'config') });
    await running.stop();
    await expect(get(running.urls[0]!)).rejects.toThrow(/ECONNREFUSED/);
  });

  it('names the command and its output when a server exits before it answers', async () => {
    const root = await tmpDir();
    await expect(
      startServers({ command: `node -e "console.error('no config'); process.exit(3)"` }, { workers: 1, root, configDir: join(root, 'config') }),
    ).rejects.toMatchObject({ code: 'testing.e2e', message: expect.stringMatching(/exited with code 3[\s\S]*no config/) });
  });
});
