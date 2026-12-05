// App Platform in memory, with the answer shapes of the recorded app in
// fixtures/http/digitalocean-app/app.json. A spec update starts a deployment that is ACTIVE at
// once, or ERROR when `failNext` is set; an ERROR deployment leaves the active one serving.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FetchLike } from '../../src/index.mts';

const FIXTURE = join(import.meta.dirname, '..', '..', '..', 'fixtures', 'http', 'digitalocean-app', 'app.json');

interface Recorded {
  exchanges: Array<{ request: { url: string }; response: { body: { app: Record<string, unknown> } } }>;
}

export const APP_URL = (JSON.parse(readFileSync(FIXTURE, 'utf8')) as Recorded).exchanges[0]?.request.url as string;

export function appPlatformWorld() {
  const recorded = (JSON.parse(readFileSync(FIXTURE, 'utf8')) as Recorded).exchanges[0]?.response.body.app as Record<string, unknown>;
  const state = {
    app: structuredClone(recorded),
    deployments: new Map<string, Record<string, unknown>>(),
    failNext: false,
    puts: [] as unknown[],
    next: 2,
  };
  const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetch: FetchLike = async (url, init) => {
    if (url === APP_URL && init.method === 'GET') return json({ app: state.app });
    if (url === APP_URL && init.method === 'PUT') {
      const { spec } = JSON.parse(init.body ?? '{}') as { spec: Record<string, unknown> };
      state.puts.push(spec);
      const id = `dep-${String(state.next++).padStart(4, '0')}`;
      const phase = state.failNext ? 'ERROR' : 'ACTIVE';
      state.failNext = false;
      const deployment = { id, spec, phase, created_at: '2026-11-13T10:00:00Z', cause: 'app spec updated' };
      state.deployments.set(id, deployment);
      state.app = { ...state.app, spec, ...(phase === 'ACTIVE' ? { active_deployment: deployment } : {}) };
      return json({ app: { ...state.app, pending_deployment: { id } } });
    }
    const dep = /\/deployments\/([^/?]+)$/.exec(url)?.[1];
    if (dep && init.method === 'GET') {
      const d = state.deployments.get(dep);
      return d ? json({ deployment: d }) : json({ id: 'not_found', message: 'deployment not found' }, 404);
    }
    return json({ id: 'not_found', message: `no route ${init.method} ${url}` }, 404);
  };
  return { fetch, state };
}
