import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { lwTailnet, TAILNET_COMMANDS } from '../../../src/commands/lw-tailnet.mts';
import { serveCommand } from '../../../src/commands/lw-tailnet-serve.mts';
import { fakeTailnetDeps, NO_DAEMON } from '../../../src/testing/index.mts';

/** `lw-tailnet serve` on a fake machine. `stops` counts the stop sources that the verb takes. */
async function machine() {
  const dir = await tmpDir();
  const fake = fakeTailnetDeps(join(dir, 'machine'), { env: { DEV_TAILNET_DIR: join(dir, 'tailnet') } });
  fake.deps.tools = () => NO_DAEMON;
  const err: string[] = [];
  const stops = { count: 0 };
  const serve = serveCommand(() => {
    stops.count += 1;
    return { signal: new AbortController().signal, dispose: () => undefined };
  });
  const run = (...argv: string[]): Promise<number> => lwTailnet(['serve', ...argv], { out: () => undefined, err: (l) => err.push(l), deps: fake.deps, commands: { ...TAILNET_COMMANDS, serve } });
  return { run, err, stops };
}

describe('lw-tailnet serve', () => {
  it.each([
    ['no words', [], 'lw-tailnet serve: usage: lw-tailnet serve <instance> <port>'],
    ['no port', ['web'], 'lw-tailnet serve: usage: lw-tailnet serve <instance> <port>'],
    ['a third word', ['web', '3000', 'extra'], 'lw-tailnet serve: usage: lw-tailnet serve <instance> <port>'],
    ['a bad instance name', ['Web_1', '3000'], 'lw-tailnet serve: The instance name "Web_1" must match ^[a-z0-9-]{1,30}$.'],
    ['port 0', ['web', '0'], 'lw-tailnet serve: The port "0" must be an integer from 1 to 65535.'],
    ['a port above 65535', ['web', '65536'], 'lw-tailnet serve: The port "65536" must be an integer from 1 to 65535.'],
    ['a port with letters', ['web', '30x0'], 'lw-tailnet serve: The port "30x0" must be an integer from 1 to 65535.'],
    ['a negative port', ['web', '-1'], 'lw-tailnet serve: The port "-1" must be an integer from 1 to 65535.'],
  ])('exits 2 for %s before it takes a stop source', async (_case, argv, line) => {
    const m = await machine();
    expect(await m.run(...argv)).toBe(2);
    expect(m.err).toEqual([line]);
    expect(m.stops.count).toBe(0);
  });
});
