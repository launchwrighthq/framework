import { describe, expect, it } from 'vitest';
import type { RunnerResult } from '../../../src/index.mts';
import { fleetHosts, type FleetRunner, hookArgv, parseHosts, releaseFleet, type RunFleetHook } from '../../../src/services/fleet-runner.mts';

/** Two hosts in the JSON of a status hook, with the extra keys that `lw-fleet status --json` gives. */
const STATUS = `${JSON.stringify({
  hosts: [
    { id: 'a1b2c3d4e5f6', pool: 'speech', shape: 'small', provider: 'runpod', state: 'running', beat: '2026-11-19T10:00:00+00:00' },
    { id: 'f6e5d4c3b2a1', pool: 'chat', shape: 'small', provider: 'local-docker', state: 'starting', beat: null },
  ],
  budget: 'USD 12 of 100',
})}\n`;

const HOOK: RunFleetHook = {
  module: 'gpu',
  status: hookArgv('lw-fleet --config {config} status --json', '/run/gpu.fleet.config.json'),
  stop: hookArgv('lw-fleet --config {config} down', '/run/gpu.fleet.config.json'),
};

/** A runner that answers each subcommand with its result and records the arguments. */
function fakeRunner(answers: Record<string, RunnerResult>): { runner: FleetRunner; calls: string[][] } {
  const calls: string[][] = [];
  const runner: FleetRunner = async (args) => {
    calls.push(args);
    const answer = answers[args[3]!];
    if (!answer) throw new Error(`no answer for ${args.join(' ')}`);
    return answer;
  };
  return { runner, calls };
}

const ok = (stdout: string): RunnerResult => ({ code: 0, stdout, stderr: '' });

describe('hookArgv', () => {
  it('splits a hook command and puts the config path in place', () => {
    expect(hookArgv(' lw-fleet  --config {config} status --json ', '/run/a b.json')).toEqual(['lw-fleet', '--config', '/run/a b.json', 'status', '--json']);
  });
});

describe('parseHosts', () => {
  it('reads the id, pool, shape, provider and state of each host', () => {
    expect(parseHosts(STATUS)).toEqual([
      { id: 'a1b2c3d4e5f6', pool: 'speech', shape: 'small', provider: 'runpod', state: 'running' },
      { id: 'f6e5d4c3b2a1', pool: 'chat', shape: 'small', provider: 'local-docker', state: 'starting' },
    ]);
  });

  it.each([
    ['text that is no JSON', 'a1b2c3d4e5f6  speech  small  runpod  running\n'],
    ['JSON without a hosts list', '{"budget": "USD 0 of 5"}\n'],
    ['a host without a state', '{"hosts": [{"id": "a", "pool": "p", "shape": "s", "provider": "x"}]}\n'],
  ])('refuses %s with dev.fleet.status', (_name, stdout) => {
    expect(() => parseHosts(stdout)).toThrow(expect.objectContaining({ code: 'dev.fleet.status' }));
  });
});

describe('fleetHosts', () => {
  it('runs the status hook of the run in the project root', async () => {
    const { runner, calls } = fakeRunner({ status: ok(STATUS) });
    expect(await fleetHosts(runner, '/p', HOOK)).toHaveLength(2);
    expect(calls).toEqual([['lw-fleet', '--config', '/run/gpu.fleet.config.json', 'status', '--json']]);
  });

  it('fails with dev.fleet.status when the status call fails', async () => {
    const { runner } = fakeRunner({ status: { code: 2, stdout: '', stderr: 'lw-fleet: cannot read config\n' } });
    await expect(fleetHosts(runner, '/p', HOOK)).rejects.toMatchObject({ code: 'dev.fleet.status', message: 'The fleet status of module gpu failed: lw-fleet: cannot read config' });
  });
});

describe('releaseFleet', () => {
  it('reports the released hosts after the stop hook', async () => {
    const { runner, calls } = fakeRunner({ down: ok('2 hosts released\n') });
    expect(await releaseFleet(runner, '/p', HOOK)).toEqual({ ok: true, lines: ['fleet: 2 hosts released'] });
    expect(calls).toEqual([HOOK.stop]);
  });

  it('names each host that still lives with its provider and the error', async () => {
    const error = 'lw-fleet: gpu.provider.unreachable: runpod did not answer';
    const { runner } = fakeRunner({ down: { code: 1, stdout: '', stderr: `${error}\n` }, status: ok(STATUS) });
    expect(await releaseFleet(runner, '/p', HOOK)).toEqual({
      ok: false,
      lines: [`fleet: release failed: host a1b2c3d4e5f6 provider runpod: ${error}`, `fleet: release failed: host f6e5d4c3b2a1 provider local-docker: ${error}`],
    });
  });
});
