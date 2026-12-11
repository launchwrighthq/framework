import { existsSync } from 'node:fs';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MACHINE_DEFAULTS } from '../../../src/index.mts';
import { dns, HOOK, LAN, OTHER_SUFFIX, STUB_SUFFIX, stubCalls, tailnetBench, up, writeMachineFile } from '../../support/tailnet-bench.mts';

describe('addVerb', () => {
  it('joins each instance of the scope, the broker instance with the broker tags', async () => {
    const b = await tailnetBench();
    expect(await b.run('add', (v, t) => v.add(t, []))).toBe(0);
    expect(await b.ups()).toEqual([up('web', MACHINE_DEFAULTS.tags), up('broker', MACHINE_DEFAULTS.fleet.brokerTags)]);
  });

  it('exits 2 for a bad instance name before any change', async () => {
    const b = await tailnetBench();
    expect(await b.run('add', (v, t) => v.add(t, ['web', 'Bad_Name']))).toBe(2);
    expect(b.err.at(-1)).toContain('The instance name "Bad_Name" must match');
    expect(await stubCalls(b.argsFile)).toEqual([]);
    expect(existsSync(b.tailnetDir)).toBe(false);
  });

  it('exits 2 and names the form with no name on a machine with no project', async () => {
    const b = await tailnetBench({});
    expect(await b.run('add', (v, t) => v.add(t, []))).toBe(2);
    expect(b.err.at(-1)).toBe('lw-tailnet add: usage: lw-tailnet add <instance> [<instance> ...]');
    expect(await stubCalls(b.argsFile)).toEqual([]);
  });

  it('stops on an auth key file that another account can read, and passes a private file by path with no key in argv', async () => {
    const b = await tailnetBench();
    const key = 'fixture-auth-key-0001';
    await mkdir(b.machineDir, { recursive: true });
    const file = join(b.machineDir, MACHINE_DEFAULTS.authKeyFile);
    await writeFile(file, `${key}\n`, { mode: 0o644 });
    await chmod(file, 0o644);
    expect(await b.run('add', (v, t) => v.add(t, ['web']))).toBe(1);
    expect(b.err.at(-1)).toBe(`lw-tailnet add: dev.tailnet.mode: The auth key file ${file} has mode 0644, so another account can read it. Run "chmod 600 ${file}".`);
    expect(await stubCalls(b.argsFile)).toEqual([]);

    await chmod(file, 0o600);
    expect(await b.run('add', (v, t) => v.add(t, ['web']))).toBe(0);
    expect(await b.ups()).toEqual([up('web', MACHINE_DEFAULTS.tags, file)]);
    expect((await stubCalls(b.argsFile)).join('\n')).not.toContain(key);
    expect(b.err.join('\n')).not.toContain(key);
  });

  it('refuses an instance of another tailnet with tunnel.tailnet.other and changes no access', async () => {
    const b = await tailnetBench({ env: { STUB_SUFFIX: OTHER_SUFFIX } });
    await writeMachineFile(b.machineDir, `tailnet = "${STUB_SUFFIX}"\n[lan]\naddress = "${LAN.address}"\nallow = ["${LAN.allow}"]\ndnsHook = "${HOOK}"\n`);
    expect(await b.run('add', (v, t) => v.add(t, ['web']))).toBe(1);
    expect(b.err.at(-1)).toBe(
      `lw-tailnet add: tunnel.tailnet.other: Instance web is on the tailnet ${OTHER_SUFFIX}, and the machine file names the tailnet ${STUB_SUFFIX}. Run "lw-tailnet remove web", then "lw-tailnet add web".`,
    );
    expect(b.out).toEqual([]);
    expect(b.fake.runs).toEqual([]);
    expect(b.fake.adminSteps).toEqual([]);
  });

  it('runs the DNS hook and prints one record per instance while LAN access is on', async () => {
    const b = await tailnetBench();
    await writeMachineFile(b.machineDir, `[lan]\naddress = "${LAN.address}"\nallow = ["${LAN.allow}"]\ndnsHook = "${HOOK}"\n`);
    expect(await b.run('add', (v, t) => v.add(t, ['web']))).toBe(0);
    expect(b.fake.runs).toEqual([[HOOK, 'add', dns('web'), LAN.address]]);
    expect(b.out.at(-1)).toBe(`${dns('web')} A ${LAN.address}`);
  });

  it('exits 0 and prints the output and the record of a DNS hook that fails', async () => {
    const b = await tailnetBench();
    await writeMachineFile(b.machineDir, `[lan]\naddress = "${LAN.address}"\nallow = ["${LAN.allow}"]\ndnsHook = "${HOOK}"\n`);
    b.fake.answers.run = async () => ({ code: 1, output: 'the gateway refused the record\n' });
    expect(await b.run('add', (v, t) => v.add(t, ['web']))).toBe(0);
    expect(b.err.slice(-3)).toEqual([`The DNS hook ${HOOK} failed with code 1.`, 'the gateway refused the record', `Add the record by hand: ${dns('web')} A ${LAN.address}`]);
  });
});

describe('removeVerb', () => {
  it('runs the DNS hook, logs the node out and deletes the state folder', async () => {
    const b = await tailnetBench();
    await writeMachineFile(b.machineDir, `[lan]\ndnsHook = "${HOOK}"\n`);
    expect(await b.run('add', (v, t) => v.add(t, ['web']))).toBe(0);
    expect(await b.run('remove', (v, t) => v.remove(t, 'web'))).toBe(0);
    expect(b.fake.runs).toEqual([[HOOK, 'remove', dns('web')]]);
    expect((await stubCalls(b.argsFile)).at(-1)).toMatch(/ logout$/);
    expect(existsSync(join(b.tailnetDir, 'web'))).toBe(false);
    expect(b.out.at(-1)).toBe('removed web');
  });
});

describe('statusVerb', () => {
  it('prints the machine keys, both access states and one line per instance, and the same data as JSON', async () => {
    const b = await tailnetBench();
    expect(await b.run('add', (v, t) => v.add(t, []))).toBe(0);
    // A daemon of another owner answers for web: the stub reads `external` in the socket file so.
    const socket = join(b.tailnetDir, 'web', 'tailscaled.sock');
    await writeFile(socket, 'external');
    b.out.length = 0;
    expect(await b.run('status', (v, t) => v.status(t, undefined, 'text'))).toBe(0);
    expect(b.out[0]).toBe(`machine file ${join(b.machineDir, 'tailnet.toml')} (absent: each key has its default)`);
    expect(b.out).toContain(`loginServer ${MACHINE_DEFAULTS.loginServer}`);
    expect(b.out).toContain(`fleet.hostTags ${MACHINE_DEFAULTS.fleet.hostTags.join(', ')}`);
    expect(b.out.slice(-4)).toEqual([
      'local access off',
      'LAN access off',
      `broker\tstopped\t-\t-\t${join(b.tailnetDir, 'broker', 'tailscaled.sock')}\t-`,
      `web\texternal\tRunning\t${dns('web')}\t${socket}\t${MACHINE_DEFAULTS.tags.join(',')}`,
    ]);

    b.out.length = 0;
    expect(await b.run('status', (v, t) => v.status(t, 'web', 'json'))).toBe(0);
    const status = JSON.parse(b.out.join('\n')) as { machine: { loginServer: string }; local: { installed: boolean }; lan: { allow: string[] }; instances: unknown[] };
    expect(status.machine.loginServer).toBe(MACHINE_DEFAULTS.loginServer);
    expect(status.local.installed).toBe(false);
    expect(status.lan).toEqual({ allow: [] });
    expect(status.instances).toEqual([{ name: 'web', daemon: 'external', backendState: 'Running', dnsName: dns('web'), endpoint: socket, tags: [...MACHINE_DEFAULTS.tags] }]);
  });

  it('names the instances of the machine for an instance that does not exist', async () => {
    const b = await tailnetBench({});
    expect(await b.run('add', (v, t) => v.add(t, ['web']))).toBe(0);
    expect(await b.run('status', (v, t) => v.status(t, 'api', 'text'))).toBe(1);
    expect(b.err.at(-1)).toBe('lw-tailnet status: no instance api. Instances: web.');
  });
});
