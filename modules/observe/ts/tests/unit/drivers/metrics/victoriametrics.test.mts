import { describe, expect, it } from 'vitest';
import { type FetchLike, VictoriaMetricsDriver } from '../../../../src/index.mts';

const TARGET = { app: 'acme', instance: 'acme@host-1' };

/** The body that a driver with `labels` and `target` sends for one counter. */
async function sentBody(labels: Record<string, string>, target?: typeof TARGET): Promise<string> {
  const bodies: string[] = [];
  const fetch: FetchLike = async (_url, init) => {
    bodies.push(init.body);
    return new Response(null, { status: 204 });
  };
  const d = new VictoriaMetricsDriver({ url: 'http://victoriametrics:8428', labels, intervalMs: 0 }, { fetch, ...(target !== undefined ? { target } : {}) });
  d.counter('jobs_total', 1);
  await d.flush();
  return bodies.join('');
}

describe('VictoriaMetricsDriver', () => {
  it('labels each series with the instance of its target', async () => {
    expect(await sentBody({ job: 'api' }, TARGET)).toMatch(/^jobs_total\{instance="acme@host-1",job="api"\} 1 \d+$/m);
  });

  it('keeps the instance label of the config over the target', async () => {
    expect(await sentBody({ instance: 'api-1' }, TARGET)).toMatch(/^jobs_total\{instance="api-1"\} 1 \d+$/m);
  });

  it('sends no instance label without a target', async () => {
    expect(await sentBody({})).toMatch(/^jobs_total 1 \d+$/m);
  });
});
