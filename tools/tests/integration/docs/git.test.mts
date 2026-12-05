import { chmodSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { git } from '../../../docs/git.mts';

afterEach(() => {
  vi.unstubAllEnvs();
});

/** A `git` first on PATH that never answers. `exec` makes the stub the child, so SIGKILL ends it. */
async function stuckGit(): Promise<string> {
  const bin = await tmpDir();
  const stub = join(bin, 'git');
  writeFileSync(stub, '#!/bin/sh\nexec sleep 600\n');
  chmodSync(stub, 0o755);
  vi.stubEnv('PATH', `${bin}${delimiter}${process.env.PATH ?? ''}`);
  return bin;
}

describe('git', () => {
  it('stops a stuck git when its timeout passes', async () => {
    const root = await stuckGit();
    expect(() => git(root, ['rev-parse', 'HEAD'], 300)).toThrow(expect.objectContaining({ code: 'docs.git', context: { timeoutMs: 300 } }));
  });
});
