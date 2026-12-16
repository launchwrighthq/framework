import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { type ExampleServer, startExampleServer } from '../../../../src/services/examples/server.mts';

/** A server that answers 503 on its first request and 200 after, on the port of env `PORT`. */
const SERVER = `
import { createServer } from 'node:http';
let calls = 0;
createServer((req, res) => {
  calls += 1;
  res.writeHead(calls === 1 ? 503 : 200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ path: req.url, port: process.env.PORT }));
}).listen(Number(process.env.PORT), '127.0.0.1');
`;

const running: ExampleServer[] = [];

afterEach(async () => {
  for (const server of running.splice(0)) await server.stop();
});

describe('startExampleServer', () => {
  it('starts the command on a free port and waits for an answer below 500', async () => {
    const cwd = await tmpDir();
    await writeFile(join(cwd, 'serve.mjs'), SERVER);
    const server = await startExampleServer({ command: 'node serve.mjs', cwd, readyPath: '/ready', env: { PATH: process.env['PATH'] } });
    running.push(server);
    const port = new URL(server.url).port;
    expect(await (await fetch(`${server.url}/v1/me`)).json()).toEqual({ path: '/v1/me', port });
  });

  it('throws build.example.server with the output when the command exits first', async () => {
    const cwd = await tmpDir();
    await expect(startExampleServer({ command: `node -e "console.log('no server here'); process.exit(3)"`, cwd, readyPath: '/', env: { PATH: process.env['PATH'] } })).rejects.toMatchObject({
      code: 'build.example.server',
      message: expect.stringContaining('exited with code 3 before it answered.\nno server here'),
    });
  });

  it('stops the server so its port no longer answers', async () => {
    const cwd = await tmpDir();
    await writeFile(join(cwd, 'serve.mjs'), SERVER);
    const server = await startExampleServer({ command: 'node serve.mjs', cwd, readyPath: '/', env: { PATH: process.env['PATH'] } });
    await server.stop();
    await expect(fetch(`${server.url}/`)).rejects.toThrow();
  });
});
