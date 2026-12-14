import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CLOCK, createContainer, jsonLogger, LaunchwrightError } from '@launchwrighthq/kernel';
import { fakeClock, tmpDir } from '@launchwrighthq/kernel/testing';
import { standaloneContext } from '@launchwrighthq/queue';
import { describe, expect, it } from 'vitest';
import { OPS_STATUS_ROUTER, type StatusEvent, type StatusEventSink } from '../../../../src/status/index.mts';
import { sourceJob, sourceJobKind } from '../../../../src/status/jobs/source.job.mts';
import { loadStatusAdapters } from '../../../../src/status/services/adapter-files.mts';

const silent = jsonLogger({ write: () => undefined });

/** A source file as a project writes it, without the package import, so the temp folder needs no node_modules. */
const SOURCE = `export default {
  kind: 'status-source',
  name: 'queue-depth',
  schedule: '*/5 * * * *',
  run: async () => [{ key: 'queue.depth', severity: 'warning', state: 'firing', title: 'queue depth 1200' }],
};
`;

const PROBE = `export default { kind: 'status-probe', name: 'acme', capabilities: ['auth'], config: { parse: (c) => c }, probe: async () => ({ ok: true, detail: 'ok' }) };\n`;

function recordingRouter(): StatusEventSink & { routed: StatusEvent[] } {
  const routed: StatusEvent[] = [];
  const route = async (event: StatusEvent) => {
    routed.push(event);
    return { eventId: 'e1', delivered: ['-1001'], dropped: false, muted: false, held: false, duplicate: false };
  };
  return { routed, route, routeMany: (events) => Promise.all(events.map(route)) };
}

describe('loadStatusAdapters', () => {
  it('loads the probe and source files of the folder and skips other files', async () => {
    const dir = await tmpDir();
    await writeFile(join(dir, 'queue-depth.source.mjs'), SOURCE);
    await writeFile(join(dir, 'acme.probe.mjs'), PROBE);
    await writeFile(join(dir, 'notes.txt'), 'not an adapter');
    const adapters = await loadStatusAdapters(dir);
    expect(adapters.probes.map((p) => p.name)).toEqual(['acme']);
    expect(adapters.sources.map((s) => s.name)).toEqual(['queue-depth']);
  });

  it('gives no adapters for a missing folder and refuses a file named unlike its export', async () => {
    const dir = await tmpDir();
    expect(await loadStatusAdapters(join(dir, 'none'))).toEqual({ probes: [], sources: [] });
    await writeFile(join(dir, 'other.source.mjs'), SOURCE);
    await expect(loadStatusAdapters(dir)).rejects.toBeInstanceOf(LaunchwrightError);
  });
});

describe('sourceJob', () => {
  it('sends the events of a project source file to the router with the source name', async () => {
    const dir = await tmpDir();
    await writeFile(join(dir, 'queue-depth.source.mjs'), SOURCE);
    const [source] = (await loadStatusAdapters(dir)).sources;
    if (source === undefined) throw new Error('the source file did not load');
    const job = sourceJob(source);
    expect(job.kind).toBe(sourceJobKind('queue-depth'));
    const router = recordingRouter();
    const container = createContainer();
    container.instance(OPS_STATUS_ROUTER, router);
    container.instance(CLOCK, fakeClock('2026-12-13T12:00:00Z'));
    await job.handle(undefined, standaloneContext({ id: 'j1', kind: job.kind, attempts: 1, maxAttempts: 3, tenantId: null, container, log: silent }));
    expect(router.routed).toEqual([{ source: 'queue-depth', key: 'queue.depth', severity: 'warning', state: 'firing', title: 'queue depth 1200' }]);
  });
});
