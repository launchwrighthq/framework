import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MACHINE_DEFAULTS } from '../../../src/index.mts';
import { dns, OTHER_SUFFIX, runningInstance, STUB_SUFFIX, tailnetBench, writeMachineFile } from '../../support/tailnet-bench.mts';

describe('setupVerb', () => {
  it('writes the machine file, prints the policy and joins each instance, and a second run changes nothing', async () => {
    const b = await tailnetBench();
    expect(await b.run('setup', (v, t) => v.setup(t, { local: 'keep' }))).toBe(0);
    const file = join(b.machineDir, 'tailnet.toml');
    const text = await readFile(file, 'utf8');
    expect(text).toContain(`# loginServer = "${MACHINE_DEFAULTS.loginServer}"`);
    expect(text).toContain(`# fleet.keyTtlSeconds = ${MACHINE_DEFAULTS.fleet.keyTtlSeconds}`);
    const policy = JSON.parse(b.out.find((line) => line.startsWith('{'))!) as { tagOwners: Record<string, string[]> };
    expect(Object.keys(policy.tagOwners)).toEqual([...MACHINE_DEFAULTS.tags, ...MACHINE_DEFAULTS.fleet.brokerTags, ...MACHINE_DEFAULTS.fleet.hostTags]);
    expect(b.out.slice(-2)).toEqual([`web\t${dns('web')}`, `broker\t${dns('broker')}`]);
    const joined = await b.ups();
    expect(joined).toHaveLength(2);

    expect(await b.run('setup', (v, t) => v.setup(t, { local: 'keep' }))).toBe(0);
    expect(await b.ups()).toEqual(joined);
    expect(await readFile(file, 'utf8')).toBe(text);
    expect(b.out.slice(-2)).toEqual([`web\t${dns('web')}\talready joined`, `broker\t${dns('broker')}\talready joined`]);
    expect(b.fake.adminSteps).toEqual([]);
  });

  it('joins only the named instances on a machine with no project', async () => {
    const b = await tailnetBench({});
    expect(await b.run('setup', (v, t) => v.setup(t, { local: 'keep', instances: ['a', 'b'] }))).toBe(0);
    expect(b.out.slice(-2)).toEqual([`a\t${dns('a')}`, `b\t${dns('b')}`]);
    expect(await b.ups()).toHaveLength(2);
  });

  it('writes the tailnet of the first join into the machine file', async () => {
    const b = await tailnetBench({});
    expect(await b.run('setup', (v, t) => v.setup(t, { local: 'keep', instances: ['a'] }))).toBe(0);
    const text = await readFile(join(b.machineDir, 'tailnet.toml'), 'utf8');
    expect(text).toContain(`# tailnet = "<suffix>"\ntailnet = "${STUB_SUFFIX}"\n`);
    expect(b.err.at(-1)).toBe(`wrote tailnet = "${STUB_SUFFIX}" to ${join(b.machineDir, 'tailnet.toml')}`);
  });

  it('keeps a recorded tailnet, and moves it only with retarget', async () => {
    const b = await tailnetBench({});
    const file = await writeMachineFile(b.machineDir, `tailnet = "${OTHER_SUFFIX}"\n`);
    expect(await b.run('setup', (v, t) => v.setup(t, { local: 'keep', instances: ['a'] }))).toBe(1);
    expect(b.err.at(-1)).toBe(
      `lw-tailnet setup: tunnel.tailnet.other: Instance a is on the tailnet ${STUB_SUFFIX}, and the machine file names the tailnet ${OTHER_SUFFIX}. Run "lw-tailnet remove a", then "lw-tailnet add a".`,
    );
    expect(await readFile(file, 'utf8')).toBe(`tailnet = "${OTHER_SUFFIX}"\n`);

    expect(await b.run('setup', (v, t) => v.setup(t, { local: 'keep', instances: ['a'], tailnet: 'retarget' }))).toBe(0);
    expect(await readFile(file, 'utf8')).toBe(`tailnet = "${STUB_SUFFIX}"\n`);
    expect(b.err.at(-1)).toBe(`moved the tailnet of ${file} from ${OTHER_SUFFIX} to ${STUB_SUFFIX}`);
  });

  it('adopts the instances that run on one tailnet, joins no node, and keeps a folder with no daemon', async () => {
    const b = await tailnetBench({});
    await runningInstance(b.tailnetDir, 'a', OTHER_SUFFIX);
    await runningInstance(b.tailnetDir, 'b', OTHER_SUFFIX);
    await mkdir(join(b.tailnetDir, 'old'), { recursive: true });
    expect(await b.run('setup', (v, t) => v.setup(t, { local: 'keep' }))).toBe(0);
    const text = await readFile(join(b.machineDir, 'tailnet.toml'), 'utf8');
    expect(text).toContain(`tailnet = "${OTHER_SUFFIX}"\n`);
    expect(text).toContain('machine = "laptop"\n');
    expect(b.out.filter((line) => line.startsWith('adopted'))).toEqual([`adopted\ta\ta-laptop.${OTHER_SUFFIX}`, `adopted\tb\tb-laptop.${OTHER_SUFFIX}`]);
    expect(b.err).toContain('instance old: no daemon answers, so its folder stays as it is. "lw-tailnet doctor" names it.');
    expect(await b.ups()).toEqual([]);
    expect(existsSync(join(b.tailnetDir, 'old'))).toBe(true);
  });

  it('refuses instances on two tailnets with tunnel.tailnet.adopt and writes no machine file', async () => {
    const b = await tailnetBench({});
    await runningInstance(b.tailnetDir, 'a', OTHER_SUFFIX);
    await runningInstance(b.tailnetDir, 'b', STUB_SUFFIX);
    expect(await b.run('setup', (v, t) => v.setup(t, { local: 'keep' }))).toBe(1);
    expect(b.err.at(-1)).toBe(
      `lw-tailnet setup: tunnel.tailnet.adopt: The instances sit on 2 tailnets: a on ${OTHER_SUFFIX}, b on ${STUB_SUFFIX}. One machine has one dev tailnet, so ${join(b.machineDir, 'tailnet.toml')} does not change. Run "lw-tailnet remove <instance>" for each instance of the wrong tailnet, then run setup again.`,
    );
    expect(existsSync(join(b.machineDir, 'tailnet.toml'))).toBe(false);
    expect(await b.ups()).toEqual([]);
  });

  it('writes the machine file and joins nothing on a machine with no project and no name', async () => {
    const b = await tailnetBench({});
    expect(await b.run('setup', (v, t) => v.setup(t, { local: 'keep' }))).toBe(0);
    expect(b.err.at(-1)).toBe('no instance named, so no instance joins: run "lw-tailnet add <instance>"');
    expect(await b.ups()).toEqual([]);
  });
});
