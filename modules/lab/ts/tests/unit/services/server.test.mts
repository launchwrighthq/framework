import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { labMeta } from '../../../src/services/meta.mts';
import { type LabServer, labRoots } from '../../../src/services/server.mts';
import { hasHiddenSegment } from '../../../src/services/server-guards.mts';
import { labProject, makeMeta, readJson } from '../../support/lab-project.mts';
import { fakeServices, rawRequest, startTestServer, summaryOf } from '../../support/lab-server.mts';

const META = makeMeta({ type: 'ui', ask: { kind: 'choice', question: 'Which would you ship?' } });
const FILES = { 'lab/pricing/meta.json': META, 'lab/pricing/variants/a.tsx': 'export default () => null;', 'lab/pricing/.secret': 'hidden' };

let server: LabServer | undefined;

afterEach(async () => {
  await server?.close();
  server = undefined;
});

async function start(config: Record<string, unknown> = {}): Promise<{ root: string; server: LabServer; calls: string[]; origin: string; host: string }> {
  const root = await labProject(FILES);
  const services = fakeServices({ pricing: summaryOf('pricing', labMeta.parse(META)) });
  server = await startTestServer(root, services, config);
  const origin = new URL(server.url).origin;
  return { root, server, calls: services.calls, origin, host: new URL(server.url).host };
}

describe('startLabServer', () => {
  it('serves its url on 127.0.0.1 under /lab/', async () => {
    const { server: s } = await start();
    expect(s.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/lab\/$/);
  });

  it('refuses a Host header that is not its own address with 403', async () => {
    const { origin } = await start();
    const reply = await rawRequest(`${origin}/lab/api/experiments`, { headers: { host: 'evil.example:80' } });
    expect(reply.status).toBe(403);
  });

  it('answers a request with its own Host header', async () => {
    const { origin, host } = await start();
    const reply = await rawRequest(`${origin}/lab/api/experiments`, { headers: { host } });
    expect(reply.status).toBe(200);
    expect(JSON.parse(reply.body)).toMatchObject({ experiments: [{ slug: 'pricing' }] });
  });

  it('gives 404 to a path segment that starts with a dot', async () => {
    const { origin, host } = await start();
    const reply = await rawRequest(`${origin}/lab/files/lab/pricing/.secret`, { headers: { host } });
    expect(reply.status).toBe(404);
  });

  it('refuses a POST without the session token with 403', async () => {
    const { origin, host, calls } = await start();
    const reply = await rawRequest(`${origin}/lab/api/experiments/pricing/drop`, { method: 'POST', headers: { host, 'content-type': 'application/json' }, body: { reason: 'no' } });
    expect(reply.status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('refuses a body over config lab.bodyMaxBytes with 413', async () => {
    const { origin, host, server: s, calls } = await start({ bodyMaxBytes: 16 });
    const reply = await rawRequest(`${origin}/lab/api/experiments/pricing/drop`, { method: 'POST', headers: { host, 'x-lab-token': s.token }, body: { reason: 'a reason longer than sixteen bytes' } });
    expect(reply.status).toBe(413);
    expect(calls).toEqual([]);
  });

  it('refuses a POST with a wrong token with 403', async () => {
    const { origin, host } = await start();
    const reply = await rawRequest(`${origin}/lab/api/experiments/pricing/drop`, { method: 'POST', headers: { host, 'x-lab-token': 'wrong' }, body: { reason: 'no' } });
    expect(reply.status).toBe(403);
  });

  it('writes an answer file from a POST with the token', async () => {
    const { origin, host, root, server: s } = await start();
    const answer = { item: 'main', kind: 'choice', value: 'a', person: 'ann' };
    const reply = await rawRequest(`${origin}/lab/api/experiments/pricing/answers`, { method: 'POST', headers: { host, 'x-lab-token': s.token }, body: answer });
    expect(reply.status).toBe(200);
    expect(await readJson(root, 'lab/pricing/answers/ann/main.json')).toMatchObject(answer);
  });

  it('gives 400 to an answer that breaks the schema', async () => {
    const { origin, host, server: s } = await start();
    const reply = await rawRequest(`${origin}/lab/api/experiments/pricing/answers`, {
      method: 'POST',
      headers: { host, 'x-lab-token': s.token },
      body: { item: 'main', kind: 'rating', value: 9, person: 'ann' },
    });
    expect(reply.status).toBe(400);
    expect(JSON.parse(reply.body)).toMatchObject({ error: { code: 'lab.answer.invalid' } });
  });

  it('sends a pick of a ui experiment through the shots first', async () => {
    const { origin, host, server: s, calls } = await start();
    const reply = await rawRequest(`${origin}/lab/api/experiments/pricing/pick`, { method: 'POST', headers: { host, 'x-lab-token': s.token }, body: { variants: ['a'] } });
    expect(reply.status).toBe(200);
    expect(calls).toEqual(['shots pricing', 'pick pricing a']);
  });

  it('hands a frame path to the frame server and the rest to the app', async () => {
    const { origin, host } = await start();
    expect((await rawRequest(`${origin}/lab/cell/pricing/a`, { headers: { host } })).body).toBe('cell');
    expect((await rawRequest(`${origin}/lab/pricing`, { headers: { host } })).body).toBe('app');
  });

  it('adds the token and the scroll style to a served page', async () => {
    const root = await labProject({ ...FILES, 'lab/pricing/index.html': '<html><head><title>x</title></head><body></body></html>' });
    server = await startTestServer(root, fakeServices({}));
    const url = new URL(server.url);
    const reply = await rawRequest(`${url.origin}/lab/files/lab/pricing/index.html`, { headers: { host: url.host } });
    expect(reply.body).toBe(`<html><head><title>x</title><meta name="lab-token" content="${server.token}"><style>html,body{height:auto;overflow-y:auto}</style></head><body></body></html>`);
  });
});

describe('labRoots', () => {
  it('keeps the pnpm store of the workspace root out of the dot segment guard', async () => {
    // The Vite client sits in the pnpm store of the workspace, outside the project root.
    const roots = await labRoots('/home/dev/.work/shop');
    const workspace = roots.find((r) => existsSync(join(r, 'pnpm-workspace.yaml')));
    expect(workspace).toBeDefined();
    expect(hasHiddenSegment(`/lab/@fs${workspace}/node_modules/.pnpm/vite@8.0.0/node_modules/vite/dist/client/env.mjs`, roots)).toBe(false);
  });
});

describe('the Kit apps', () => {
  async function startWithApps(files: Record<string, string>): Promise<{ origin: string; host: string }> {
    const root = await labProject({ ...FILES, ...files });
    server = await startTestServer(root, fakeServices({ pricing: summaryOf('pricing', labMeta.parse(META)) }));
    return { origin: new URL(server.url).origin, host: new URL(server.url).host };
  }

  it('lists each app whose Vite config exists with its kit and the base of its frames', async () => {
    const { origin, host } = await startWithApps({ 'apps/client/vite.config.ts': 'export default {};', 'apps/console/vite.config.ts': 'export default {};' });
    const reply = await rawRequest(`${origin}/lab/api/kit`, { headers: { host } });
    expect(JSON.parse(reply.body).apps).toEqual([
      { kit: 'solid', base: '/lab/cell/', config: 'apps/client/vite.config.ts' },
      { kit: 'react', base: '/lab/apps/1/', config: 'apps/console/vite.config.ts' },
    ]);
  });

  it('leaves out an app whose Vite config is missing', async () => {
    const { origin, host } = await startWithApps({ 'apps/console/vite.config.ts': 'export default {};' });
    const reply = await rawRequest(`${origin}/lab/api/kit`, { headers: { host } });
    expect(JSON.parse(reply.body).apps).toEqual([{ kit: 'react', base: '/lab/apps/1/', config: 'apps/console/vite.config.ts' }]);
  });

  it('sends a path under /lab/apps/1/ to the frame server of that app', async () => {
    const { origin, host } = await startWithApps({});
    expect((await rawRequest(`${origin}/lab/apps/1/~kit`, { headers: { host } })).body).toBe('app 1');
    expect((await rawRequest(`${origin}/lab/cell/~kit`, { headers: { host } })).body).toBe('cell');
  });

  it('refuses an app number that the config does not name with 404', async () => {
    const { origin, host } = await startWithApps({});
    expect((await rawRequest(`${origin}/lab/apps/7/~kit`, { headers: { host } })).status).toBe(404);
  });
});
