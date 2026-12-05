import { jsonLogger, type Stamp } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEdgeApp, EDGE_STAMP_KEY, edgeStamp, RELEASE_HEADER, type ResponseHeaderOptions, stampModuleSource } from '../../../../src/app/index.mts';
import { SIZING } from '../../../support/providers.mts';

const STAMP: Stamp = { version: '1.4.0', release: '1842-a1b2c3d', commit: null, builtAt: '2026-11-20T10:31:07.000Z' };
const slot = globalThis as Record<symbol, unknown>;

afterEach(() => {
  vi.restoreAllMocks();
  delete slot[Symbol.for(EDGE_STAMP_KEY)];
});

/** Runs the stamp module source, as the first module of a built bundle does. */
function runStampModule(stamp: unknown): void {
  new Function(stampModuleSource(stamp as Stamp))();
}

const edgeApp = (responseHeaders?: ResponseHeaderOptions) =>
  createEdgeApp({
    sizing: SIZING,
    origin: async () => new Response('from origin', { headers: { [RELEASE_HEADER]: '1841-0000000' } }),
    logger: jsonLogger({ write: () => undefined }),
    ...(responseHeaders !== undefined ? { responseHeaders } : {}),
  });

describe('edgeStamp', () => {
  it('reads the stamp that the bundle wrote, else the dev stamp', () => {
    expect(edgeStamp()).toMatchObject({ version: '0.0.0', release: 'dev', commit: null });
    runStampModule(STAMP);
    expect(edgeStamp()).toEqual(STAMP);
  });

  it('refuses a bundle stamp that is not a stamp', () => {
    runStampModule({ ...STAMP, release: 'build-42' });
    expect(() => edgeStamp()).toThrow(expect.objectContaining({ code: 'edge.stamp.invalid' }));
  });
});

describe('createEdgeApp', () => {
  it('sends the release of its own stamp on an origin answer', async () => {
    runStampModule(STAMP);
    const res = await edgeApp().fetch(new Request('https://app.example.test/'));
    expect(await res.text()).toBe('from origin');
    expect(res.headers.get(RELEASE_HEADER)).toBe(STAMP.release);
  });

  it('binds the stamp release on each line of its default logger', async () => {
    runStampModule(STAMP);
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((line: string) => void lines.push(line));
    const app = createEdgeApp({ sizing: SIZING, origin: () => Promise.reject(new Error('origin down')) });
    expect((await app.fetch(new Request('https://app.example.test/'))).status).toBe(500);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(JSON.parse(line)).toMatchObject({ release: STAMP.release });
  });

  it('refuses the removed responseHeaders.release option', () => {
    const removed = { release: 'build-42' } as unknown as ResponseHeaderOptions;
    expect(() => edgeApp(removed)).toThrow(expect.objectContaining({ code: 'edge.app.release' }));
  });
});
