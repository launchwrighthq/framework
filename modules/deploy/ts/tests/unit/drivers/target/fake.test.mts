import { describe, expect, it } from 'vitest';
import { FakeTarget } from '../../../../src/drivers/target/fake.mts';
import type { OnceRequest } from '../../../../src/drivers/target/contract.mts';
import { CONTRACT_RELEASES } from '../../../../src/testing/index.mts';

const [r1] = CONTRACT_RELEASES;

function request(lines: string[] = []): OnceRequest {
  return { service: 'app', command: ['lw', 'db', 'migrate'], name: 'lw-migrate-r1', timeoutMs: 1000, log: (line) => lines.push(line) };
}

describe('FakeTarget', () => {
  it('records each one-off run and gives the exit code and the output that the test sets', async () => {
    const fake = new FakeTarget({ nodes: ['a', 'b'] });
    fake.onceExit = 4;
    fake.onceOutput = ['applied 0001', 'applied 0002'];
    const lines: string[] = [];
    expect(await fake.runOnce('b', r1, request(lines))).toEqual({ exit: 4, tail: ['applied 0001', 'applied 0002'] });
    expect(lines).toEqual(['applied 0001', 'applied 0002']);
    expect(fake.onceRuns).toEqual([{ node: 'b', release: 'r1', service: 'app', command: ['lw', 'db', 'migrate'], name: 'lw-migrate-r1' }]);
    expect(fake.supports('once')).toBe(true);
  });

  it('removes the container and throws deploy.release.migrate-timeout when the run times out', async () => {
    const fake = new FakeTarget({ nodes: ['a'] });
    fake.onceTimesOut = true;
    await expect(fake.runOnce('a', r1, request())).rejects.toMatchObject({ code: 'deploy.release.migrate-timeout', context: { node: 'a', service: 'app', timeoutMs: 1000 } });
    expect(fake.onceRemoved).toEqual(['lw-migrate-r1']);
    expect(fake.onceRuns).toHaveLength(1);
  });

  it('records the prepare and the digest check of every node before the first switch', async () => {
    const fake = new FakeTarget({ nodes: ['a', 'b'] });
    await fake.apply(await fake.plan(r1));
    expect(fake.calls).toEqual(['prepare:a', 'prepare:b', 'digest:a', 'digest:b', 'switch:a', 'switch:b']);
  });
});
