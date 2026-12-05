// The spawn runner on a stub program that never exits: the timeout ends it.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { spawnRunner } from '../../../src/index.mts';

describe('spawnRunner', () => {
  it('kills a stuck program at its timeout', async () => {
    const stub = join(await tmpDir(), 'stuck');
    await writeFile(stub, '#!/bin/sh\nwhile true; do :; done\n', { mode: 0o755 });
    const res = await spawnRunner(stub, [], { input: new Uint8Array(), timeoutMs: 200 });
    expect(res.code).toBeNull();
  });
});
