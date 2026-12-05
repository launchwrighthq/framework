import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { driverKinds } from '../../../docs/drivers.mts';
import { readModule } from '../../../docs/sources.mts';

const FIXTURE = resolve(import.meta.dirname, '../../../fixtures/docs/mini-repo');

async function alphaKind() {
  const [kind] = driverKinds(await readModule(FIXTURE, 'alpha'));
  return kind;
}

describe('driverKinds', () => {
  it('reads capabilities from both languages', async () => {
    expect((await alphaKind())?.capabilities).toEqual([
      { name: 'ttl', meaning: 'an entry expires after `ttlMs`.', ts: true, py: true },
      { name: 'scan', meaning: 'the store lists keys by prefix.', ts: true, py: false },
    ]);
  });
  it('lists every driver file of each language', async () => {
    const kind = await alphaKind();
    expect(kind?.drivers.map((d) => `${d.language}:${d.name}`)).toEqual(['ts:fake', 'ts:memory', 'ts:named', 'ts:remote-http', 'py:fake', 'py:open-store', 'py:pooled-store']);
  });
  it('reads the spec version and interface name', async () => {
    const kind = await alphaKind();
    expect([kind?.kind, kind?.specVersion, kind?.interfaceName]).toEqual(['store', '2', 'StoreDriver']);
  });
  it('takes the summary from the interface doc comment', async () => {
    expect((await alphaKind())?.summary).toBe('The driver of a key-value store.');
  });
  it('takes summaries from the class doc in TS and the module docstring in Python', async () => {
    const kind = await alphaKind();
    expect(kind?.drivers.map((d) => d.summary)).toEqual([
      'An in-memory store for tests.',
      'A store in a process map.',
      'A store that takes its name from the caller.',
      'A store behind an HTTP API.',
      'An in-memory store for tests.',
      'A store over the open protocol.',
      'A store that shares one pool between callers.',
    ]);
  });
  it('takes the driver name from the constructor call of the class', async () => {
    const drivers = (await alphaKind())?.drivers ?? [];
    expect(drivers.find((d) => d.summary === 'A store behind an HTTP API.')?.name).toBe('remote-http');
    expect(drivers.find((d) => d.summary === 'A store over the open protocol.')?.name).toBe('open-store');
  });
  it('turns the underscores of a Python file name into dashes', async () => {
    const drivers = (await alphaKind())?.drivers ?? [];
    expect(drivers.find((d) => d.summary === 'A store that shares one pool between callers.')?.name).toBe('pooled-store');
  });
  it('lists no helper file without a driver class', async () => {
    const names = ((await alphaKind())?.drivers ?? []).map((d) => d.name);
    expect(names.filter((name) => name === 'helpers' || name === 'retry-policy' || name === 'retry_policy')).toEqual([]);
  });
  it('reads the contract suite and the manager of each language', async () => {
    const kinds = driverKinds(await readModule(FIXTURE, 'alpha'));
    const facts = (kind: string) => kinds.find((k) => k.kind === kind)?.facts;
    expect(facts('store')?.suite).toEqual({ ts: { name: 'storeContract', file: 'modules/alpha/ts/src/testing/contract.mts', call: false }, py: null });
    expect(facts('store')?.manager).toEqual({ ts: ['StoreManager'], py: [] });
    expect(facts('zeta-voice')?.suite.py).toEqual({ name: 'zeta_voice_contract', file: 'modules/alpha/py/src/launchwright/alpha/testing/contract.py', call: true });
    expect(facts('zeta-voice')?.manager).toEqual({ ts: [], py: ['VoiceManager'] });
  });
  it('finds a Python-only kind in a nested drivers folder', async () => {
    const kinds = driverKinds(await readModule(FIXTURE, 'alpha'));
    const runner = kinds.find((k) => k.kind === 'zeta-runner');
    expect(runner).toMatchObject({
      specVersion: '3',
      interfaceName: 'ZetaRunner',
      summary: 'The `ZetaRunner` driver kind.',
      files: { tsContract: null },
    });
    expect(runner?.interfaces).toEqual({ ts: '', py: 'ZetaRunner' });
    expect(runner?.drivers).toEqual([{ name: 'fake', language: 'py', summary: 'A runner that starts no machine.' }]);
  });
  it('skips a testing contract suite as a kind', async () => {
    expect(driverKinds(await readModule(FIXTURE, 'alpha')).map((k) => k.kind)).toEqual(['store', 'zeta-runner', 'zeta-vault', 'zeta-voice']);
  });
  it('reads Python capabilities from hash comments above constants', async () => {
    const kinds = driverKinds(await readModule(FIXTURE, 'alpha'));
    expect(kinds.find((k) => k.kind === 'zeta-runner')?.capabilities).toEqual([
      { name: 'gpu', meaning: '`gpu` starts a job on a GPU machine.', ts: false, py: true },
      { name: 'selfStop', meaning: 'a job can stop itself with a key that the runner puts in it, and `revoke(label)` takes the key back.', ts: false, py: true },
    ]);
  });
  it('reads Python capabilities from a CAPABILITIES set with comment bullets', async () => {
    const kinds = driverKinds(await readModule(FIXTURE, 'alpha'));
    expect(kinds.find((k) => k.kind === 'zeta-voice')?.capabilities).toEqual([
      { name: 'clone', meaning: '`clone_voice` makes a new voice from audio samples.', ts: false, py: true },
      { name: 'stream', meaning: 'the driver sends audio before the text ends.', ts: false, py: true },
    ]);
  });
  it('keeps one interface per language for a merged kind', async () => {
    const kinds = driverKinds(await readModule(FIXTURE, 'alpha'));
    expect(kinds.find((k) => k.kind === 'zeta-voice')?.interfaces).toEqual({ ts: '', py: 'ZetaVoiceDriver' });
    expect(kinds.find((k) => k.kind === 'store')?.interfaces).toEqual({ ts: 'StoreDriver', py: '' });
  });
  it('skips a capability bullet jsdoc and reads a line comment summary', async () => {
    const vault = driverKinds(await readModule(FIXTURE, 'alpha')).find((k) => k.kind === 'zeta-vault');
    expect(vault?.summary).toBe('The `zeta-vault` driver kind: where tokens live.');
  });
  it('reads capabilities from a CAPABILITIES array without a type alias', async () => {
    const vault = driverKinds(await readModule(FIXTURE, 'alpha')).find((k) => k.kind === 'zeta-vault');
    expect(vault?.capabilities).toEqual([{ name: 'write', meaning: '`store` and `remove` need it.', ts: true, py: false }]);
  });
  it('reads a driver description from a line comment', async () => {
    const vault = driverKinds(await readModule(FIXTURE, 'alpha')).find((k) => k.kind === 'zeta-vault');
    expect(vault?.drivers).toEqual([{ name: 'fake', language: 'ts', summary: 'The test vault: tokens in memory, by id.' }]);
  });
  it('returns no kinds for a module without drivers', async () => {
    expect(driverKinds(await readModule(FIXTURE, 'beta'))).toEqual([]);
  });
});
