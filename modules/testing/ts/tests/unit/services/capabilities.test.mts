import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { binaryProbe, type CapabilityProbe, checkCapabilities, declaredIn, declaredNeeds, fakeProbe, presentFromEnv } from '../../../src/services/capabilities.mts';
import { tmpDir } from '../../../src/services/tmp-dir.mts';

/** The text of a call `<fn>('a', 'b')`. A literal call in this file would declare a capability of its own. */
function call(fn: string, ...names: string[]): string {
  return `${fn}(${names.map((n) => `'${n}'`).join(', ')})`;
}

/** A probe that counts its calls. */
function counted(reason: string | null): { probe: CapabilityProbe; calls: () => number } {
  let n = 0;
  const probe = (): string | null => {
    n += 1;
    return reason;
  };
  return { probe, calls: () => n };
}

describe('declaredNeeds', () => {
  it('reads the names of a Vitest call and a pytest marker', () => {
    const text = [call('needs', 'nft', 'ip'), `@pytest.mark.${call('needs', 'cgroup2-delegated')}`, call('needs', 'nft')].join('\n');
    expect(declaredNeeds(text)).toEqual(['nft', 'ip', 'cgroup2-delegated']);
  });

  it('ignores a call whose arguments are not plain strings', () => {
    expect(declaredNeeds(['needs(...names)', 'needs(name)', `un${call('needs', 'nft')}`].join('\n'))).toEqual([]);
  });
});

describe('declaredIn', () => {
  it('maps each planned file to its names and leaves out the others', async () => {
    const root = await tmpDir();
    await mkdir(join(root, 'tests/unit'), { recursive: true });
    await writeFile(join(root, 'tests/unit/a.test.mts'), call('needs', 'nft'));
    await writeFile(join(root, 'tests/unit/b.test.mts'), 'it("runs")');
    expect(declaredIn(root, ['tests/unit/a.test.mts', 'tests/unit/b.test.mts', 'tests/unit/gone.test.mts'])).toEqual({ 'tests/unit/a.test.mts': ['nft'] });
  });
});

describe('checkCapabilities', () => {
  it('probes each declared name once and lists the present names', () => {
    const nft = counted(null);
    const found = checkCapabilities({ 'a.test.mts': ['nft'], 'test_b.py': ['nft', 'ip'] }, { nft: nft.probe, ip: fakeProbe() });
    expect(found).toEqual({ present: ['ip', 'nft'], error: null });
    expect(nft.calls()).toBe(1);
  });

  it('fails with testing.capability.missing and names each test that needs it', () => {
    const { error } = checkCapabilities({ 'a.test.mts': ['nft'], 'test_b.py': ['nft'], 'c.test.mts': ['ip'] }, { nft: fakeProbe('no nft on PATH'), ip: fakeProbe() });
    expect(error?.code).toBe('testing.capability.missing');
    expect(error?.message).toContain('nft: no nft on PATH (needed by a.test.mts, test_b.py)');
    expect(error?.message).not.toContain('c.test.mts');
  });

  it('fails with testing.capability.unknown for a name with no probe', () => {
    const { error } = checkCapabilities({ 'a.test.mts': ['nft', 'gpu'] }, { nft: fakeProbe() });
    expect(error?.code).toBe('testing.capability.unknown');
    expect(error?.message).toContain('gpu (needed by a.test.mts)');
  });

  it('does not probe a name that lw test found present', () => {
    const nft = counted('no nft on PATH');
    expect(checkCapabilities({ 'a.test.mts': ['nft'] }, { nft: nft.probe }, presentFromEnv({ LW_TEST_CAPABILITIES: 'nft,ip' }))).toEqual({ present: ['nft'], error: null });
    expect(nft.calls()).toBe(0);
  });
});

describe('binaryProbe', () => {
  it('finds an executable file on PATH and names a missing one', async () => {
    const bin = await tmpDir();
    await writeFile(join(bin, 'nft'), '#!/bin/sh\n');
    await chmod(join(bin, 'nft'), 0o755);
    await writeFile(join(bin, 'ip'), 'not executable');
    const env = { PATH: bin };
    expect(binaryProbe('nft', env)()).toBeNull();
    expect(binaryProbe('ip', env)()).toBe('no ip on PATH');
  });
});
