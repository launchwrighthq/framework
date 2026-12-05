import { jsonLogger, provider, type Token } from '@launchwrighthq/kernel';
import { jobOf, PermanentJobError, QUEUE } from '@launchwrighthq/queue';
import { describe, expect, it } from 'vitest';
import { RENDERER, renderJob, runRenderJob } from '../../../src/index.mts';
import { bootRenderer, card } from '../../support/renderer.mts';

const log = jsonLogger({ write: () => undefined });

describe('renderer.render job', () => {
  it('is registered under its kind', () => {
    expect(renderJob.kind).toBe('renderer.render');
    expect(jobOf('renderer.render')).toBe(renderJob);
  });

  it('renders into storage and gives the storage key', async () => {
    const app = await bootRenderer({ raster: { default: 'fake' } });
    app.get(RENDERER).register(card);
    const stored = await runRenderJob({ template: 'og.card', props: { title: 'A' }, format: 'webp' }, { container: app, log, signal: new AbortController().signal });
    expect(stored.key).toMatch(/^renderer\/og\.card\/[0-9a-f]{64}\.webp$/);
    await renderJob.handle({ template: 'og.card', props: { title: 'A' } }, { container: app, log, signal: new AbortController().signal } as never);
  });

  it('turns an unknown template and bad props into a PermanentJobError', async () => {
    const app = await bootRenderer({ raster: { default: 'fake' } });
    app.get(RENDERER).register(card);
    const ctx = { container: app, log, signal: new AbortController().signal };
    await expect(runRenderJob({ template: 'og.none', props: {} }, ctx)).rejects.toBeInstanceOf(PermanentJobError);
    await expect(runRenderJob({ template: 'og.card', props: { title: 1 } }, ctx)).rejects.toBeInstanceOf(PermanentJobError);
  });

  it('enqueue checks the props, dispatches the job and gives the key that the job writes', async () => {
    const dispatched: Array<{ kind: string; payload: unknown; opts: unknown }> = [];
    const queue = {
      dispatch: async (def: { kind: string }, payload: unknown, opts: unknown) => {
        dispatched.push({ kind: def.kind, payload, opts });
        return 'job-1';
      },
    };
    const app = await bootRenderer(
      { raster: { default: 'fake' } },
      { providers: [provider({ name: 'queue-stub', register: (a) => a.instance(QUEUE as Token<unknown>, queue) })] },
    );
    const r = app.get(RENDERER).register(card);
    const out = await r.enqueue('og.card', { title: 'A' }, { tenantId: 't1', locale: 'ru' });
    expect(out.jobId).toBe('job-1');
    expect(dispatched).toEqual([{ kind: 'renderer.render', payload: { template: 'og.card', props: { title: 'A', color: '#123456' }, locale: 'ru', format: 'png' }, opts: { tenantId: 't1' } }]);
    const stored = await r.renderToStorage('og.card', { title: 'A' }, { locale: 'ru' });
    expect(stored.key).toBe(out.key);
    await expect(r.enqueue('og.card', { title: '' })).rejects.toThrow(expect.objectContaining({ code: 'renderer.props.invalid' }));
    expect(dispatched).toHaveLength(1);
  });

  it('enqueue without the queue module throws renderer.queue.missing', async () => {
    const app = await bootRenderer();
    const r = app.get(RENDERER).register(card);
    await expect(r.enqueue('og.card', { title: 'A' })).rejects.toThrow(expect.objectContaining({ code: 'renderer.queue.missing' }));
  });
});
