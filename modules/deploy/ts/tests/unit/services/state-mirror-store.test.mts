import { tmpDir } from '@launchwrighthq/testing';
import { SealedBox } from '@launchwrighthq/secrets';
import { FakeStorageDriver, LocalStorageDriver } from '@launchwrighthq/storage';
import { describe, expect, it } from 'vitest';
import { parseState } from '../../../src/services/state-file.mts';
import { mirrorObjectKey, ObjectStateMirror, type ObjectMirrorOptions } from '../../../src/services/state-mirror-store.mts';
import { makeState } from '../../support/state-files.mts';

const KEY = Buffer.alloc(32, 7).toString('base64');
const REF = { project: 'acme', environment: 'production', root: 'app' };
const AT = new Date('2026-12-15T09:30:00.000Z');

function mirror(overrides: Partial<ObjectMirrorOptions> = {}): { storage: FakeStorageDriver; mirror: ObjectStateMirror } {
  const storage = new FakeStorageDriver({}, { clock: () => AT });
  return { storage, mirror: new ObjectStateMirror({ name: 'copy', storage, box: new SealedBox({ key: KEY }), prefix: 'acme/production', ...overrides }) };
}

describe('ObjectStateMirror', () => {
  it('writes a sealed copy under the serial and hash key', async () => {
    const { storage, mirror: m } = mirror();
    const state = makeState({ serial: 3 });
    const facts = parseState(state);
    expect(await m.write(REF, state, { run: 'r1' })).toBe('written');
    const key = mirrorObjectKey('acme/production', 'app', 3, facts.sha256);
    expect([[...storage.objects.keys()], storage.objects.get(key)?.metadata]).toEqual([
      [`acme/production/app/0000000003-${facts.sha256.slice(0, 16)}.tfstate.sealed`],
      { lineage: 'lineage-a', serial: '3', sha256: facts.sha256, hash: 'canonical-1', run: 'r1' },
    ]);
  });

  it('stores a body that differs from the state and opens with the key', async () => {
    const { storage, mirror: m } = mirror();
    const state = makeState({ serial: 2, secret: 'db-password-123' });
    await m.write(REF, state, { run: 'r1' });
    const body = [...storage.objects.values()][0]?.bytes.toString('utf8') ?? '';
    expect([body.includes('db-password-123'), Buffer.from(await m.read(REF)).equals(Buffer.from(state))]).toEqual([false, true]);
  });

  it('refuses to open a copy with another seal key', async () => {
    const { storage, mirror: m } = mirror();
    await m.write(REF, makeState({ serial: 2 }), { run: 'r1' });
    const other = new ObjectStateMirror({ name: 'copy', storage, box: new SealedBox({ key: Buffer.alloc(32, 9).toString('base64') }), prefix: 'acme/production' });
    await expect(other.read(REF)).rejects.toMatchObject({ code: 'deploy.state.open' });
  });

  it('reports present for the same serial and hash', async () => {
    const { storage, mirror: m } = mirror();
    const state = makeState({ serial: 5 });
    await m.write(REF, state, { run: 'r1' });
    expect([await m.write(REF, state, { run: 'r2' }), storage.objects.size]).toEqual(['present', 1]);
  });

  it('reads a copy that holds the same state in another check_results order as present', async () => {
    const { storage, mirror: m } = mirror();
    const checks = [{ config_addr: 'var.a', status: 'pass' }, { config_addr: 'var.b', status: 'pass' }];
    const state = (order: typeof checks) => new TextEncoder().encode(JSON.stringify({ version: 4, serial: 5, lineage: 'lineage-a', resources: [], check_results: order }));
    await m.write(REF, state(checks), { run: 'r1' });
    expect([await m.write(REF, state([...checks].reverse()), { run: 'r2' }), storage.objects.size]).toEqual(['present', 1]);
  });

  it('opens a copy whose metadata holds the hash of its bytes, and reads it as present', async () => {
    // Version 0.35.0 wrote the sha256 of the bytes and no `hash` field; such a copy opens once to compare.
    const { storage, mirror: m } = mirror();
    const state = makeState({ serial: 5 });
    await m.write(REF, state, { run: 'r1' });
    const [key, object] = [...storage.objects.entries()][0] as [string, { metadata?: Record<string, string> }];
    object.metadata = { lineage: 'lineage-a', serial: '5', sha256: 'f'.repeat(64), run: 'r1' };
    expect([await m.write(REF, state, { run: 'r2' }), [...storage.objects.keys()]]).toEqual(['present', [key]]);
  });

  it('refuses the same serial with another hash', async () => {
    const { storage, mirror: m } = mirror();
    await m.write(REF, makeState({ serial: 5, resources: 1 }), { run: 'r1' });
    await expect(m.write(REF, makeState({ serial: 5, resources: 2 }), { run: 'r2' })).rejects.toMatchObject({ code: 'deploy.state.diverged' });
    expect(storage.objects.size).toBe(1);
  });

  it('refuses a state of another lineage', async () => {
    const { storage, mirror: m } = mirror();
    await m.write(REF, makeState({ serial: 5 }), { run: 'r1' });
    await expect(m.write(REF, makeState({ serial: 6, lineage: 'lineage-b' }), { run: 'r2' })).rejects.toMatchObject({ code: 'deploy.state.lineage' });
    expect(storage.objects.size).toBe(1);
  });

  it('deletes the oldest copy past keep', async () => {
    const { mirror: m } = mirror({ keep: 3 });
    for (const serial of [1, 2, 3, 4]) await m.write(REF, makeState({ serial }), { run: `r${serial}` });
    expect((await m.versions(REF)).map((v) => v.serial)).toEqual([2, 3, 4]);
  });

  it('reads one serial and the newest copy', async () => {
    const { mirror: m } = mirror();
    const states = [1, 2].map((serial) => makeState({ serial }));
    for (const state of states) await m.write(REF, state, { run: 'r' });
    expect([parseState(await m.read(REF, 1)).serial, parseState(await m.read(REF)).serial]).toEqual([1, 2]);
  });

  it('throws missing for a root without copies', async () => {
    await expect(mirror().mirror.read(REF)).rejects.toMatchObject({ code: 'deploy.state.missing' });
  });

  it('gives each version the store time of its object', async () => {
    const { mirror: m } = mirror();
    const state = makeState({ serial: 4 });
    await m.write(REF, state, { run: 'r1' });
    expect(await m.versions(REF)).toEqual([{ lineage: 'lineage-a', serial: 4, sha256: parseState(state).sha256, time: AT.toISOString() }]);
  });

  it('reads the facts from the opened copy on a store without metadata', async () => {
    const { storage, mirror: m } = mirror({ metadata: false });
    const state = makeState({ serial: 4 });
    await m.write(REF, state, { run: 'r1' });
    expect([[...storage.objects.values()][0]?.metadata, await m.versions(REF)]).toEqual([undefined, [{ lineage: 'lineage-a', serial: 4, sha256: parseState(state).sha256, time: AT.toISOString() }]]);
  });

  it('keeps the copies on the local storage driver', async () => {
    const storage = new LocalStorageDriver({ root: await tmpDir() });
    const m = new ObjectStateMirror({ name: 'nas', storage, box: new SealedBox({ key: KEY }), prefix: 'acme/production' });
    for (const serial of [1, 2]) await m.write(REF, makeState({ serial }), { run: 'r' });
    expect((await m.versions(REF)).map((v) => [v.lineage, v.serial])).toEqual([
      ['lineage-a', 1],
      ['lineage-a', 2],
    ]);
  });
});
