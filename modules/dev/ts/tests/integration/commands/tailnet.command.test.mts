import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MACHINE_DEFAULTS, type Tailnet, type TailnetVerbs, tailnetVerbs } from '@launchwrighthq/tunnel';
import { fakeTailnetDeps } from '@launchwrighthq/tunnel/testing';
import { describe, expect, it } from 'vitest';
import { tailnetCommands } from '../../../src/commands/tailnet.command.mts';
import { installModules } from '../../support/modules.mts';
import { tempDir, testProject } from '../../support/project.mts';
import { stubCalls, stubTailscale } from '../../support/tailnet.mts';

/** The machine part of each node name: the host name of the fake machine to its first dot. */
const MACHINE = 'bench';

/** A project with a surface on the instance `web` and the fleet broker on the instance `broker`, on the stub binaries. */
async function bench(processes: Record<string, Record<string, unknown>> = { 'gpu.broker': { tunnelInstance: 'broker' } }) {
  const t = await testProject();
  await installModules(t.root, ['gpu']);
  const scratch = await tempDir();
  const tailnetDir = join(scratch, 'tailnet');
  const argsFile = join(scratch, 'args');
  const driver = stubTailscale(tailnetDir, { STUB_MODE: 'needs-login', STUB_ARGS_FILE: argsFile });
  const config = {
    modules: { gpu: {} },
    dev: { project: 'fixture', surfaces: { web: { cmd: 'node web.mjs', tunnel: 'always', tunnelInstance: 'web' } }, processes },
    tunnel: { default: 'fake', drivers: { tailscale: driver } },
  };
  const fake = fakeTailnetDeps(t.configDir);
  const specs = tailnetCommands(async () => t.ctx({ config }), () => fake.deps);
  return {
    t,
    argsFile,
    driver,
    run: (name: string, args: string[] = []) => specs.find((c) => c.name === `dev tailnet ${name}`)!.run(args, {}),
    ups: async () => (await stubCalls(argsFile)).filter((line) => / up /.test(line)).map((line) => line.slice(line.indexOf(' up ') + 1)),
  };
}

describe('tailnetCommands', () => {
  it('joins each instance of the project config, the broker instance with the broker tags', async () => {
    const b = await bench();
    expect(await b.run('add')).toBe(0);
    const tags = (instance: string, list: readonly string[]): string => `--hostname=${instance}-${MACHINE} --advertise-tags=${list.join(',')}`;
    expect(await b.ups()).toEqual([`up --login-server=${MACHINE_DEFAULTS.loginServer} ${tags('web', MACHINE_DEFAULTS.tags)}`, `up --login-server=${MACHINE_DEFAULTS.loginServer} ${tags('broker', MACHINE_DEFAULTS.fleet.brokerTags)}`]);
  });

  it('gives the broker tags to the instance of a process that sets tunnelBroker', async () => {
    // A project can run a broker of its own that no fleet hook names, here gpu.control in place of gpu.broker.
    const b = await bench({ 'gpu.control': { tunnelInstance: 'own-broker', tunnelBroker: true } });
    expect(await b.run('add')).toBe(0);
    const ups = await b.ups();
    expect(ups.find((line) => line.includes('--hostname=own-broker-'))).toContain(`--advertise-tags=${MACHINE_DEFAULTS.fleet.brokerTags.join(',')}`);
  });

  it('prints the error of a verb with the command name and its code, and exits 1', async () => {
    const b = await bench();
    await mkdir(b.t.configDir, { recursive: true });
    const file = join(b.t.configDir, MACHINE_DEFAULTS.authKeyFile);
    await writeFile(file, 'fixture-auth-key-0001\n', { mode: 0o644 });
    await chmod(file, 0o644);
    expect(await b.run('add', ['web'])).toBe(1);
    expect(b.t.lines.err.at(-1)).toBe(`lw dev tailnet add: dev.tailnet.mode: The auth key file ${file} has mode 0644, so another account can read it. Run "chmod 600 ${file}".`);
  });

  it('calls the verb of the tunnel package with the instances, the driver entry and the login time of the project', async () => {
    const t = await testProject();
    const config = {
      dev: { project: 'fixture', surfaces: { web: { cmd: 'node web.mjs', tunnel: 'always', tunnelInstance: 'web' } }, limits: { tailnetLoginMs: 1234 } },
      tunnel: { default: 'fake', drivers: { tailscale: { driver: 'tailscale', tailnetDir: '/home/dev/tailnet' } } },
    };
    const calls: Array<{ verb: string; input: unknown[]; scope: Record<string, unknown> }> = [];
    const record =
      (verb: string) =>
      async (t: Tailnet, ...input: unknown[]): Promise<number> => {
        calls.push({ verb, input, scope: { command: t.command, instances: t.instances, driver: t.driver, loginMs: t.loginMs } });
        return 0;
      };
    const verbs = Object.fromEntries(Object.keys(tailnetVerbs).map((verb) => [verb, record(verb)])) as unknown as TailnetVerbs;
    const fake = fakeTailnetDeps(t.configDir);
    const specs = tailnetCommands(async () => t.ctx({ config }), () => fake.deps, verbs);
    const run = (name: string, args: string[], opts: Record<string, unknown> = {}): Promise<number> => specs.find((c) => c.name === `dev tailnet ${name}`)!.run(args, opts);

    expect(await run('setup', [], { local: true, retarget: true })).toBe(0);
    expect(await run('add', ['web', 'api'])).toBe(0);
    expect(await run('remove', ['web'])).toBe(0);
    expect(await run('status', ['web'], { json: true })).toBe(0);
    expect(await run('doctor', [])).toBe(0);
    expect(await run('local', ['off'])).toBe(0);
    expect(await run('lan', ['on', '192.0.2.10', '192.0.2.20'])).toBe(0);
    expect(await run('policy', [], { apply: true, json: true })).toBe(0);

    const scope = { command: 'lw dev tailnet', instances: [{ name: 'web', broker: false }], driver: { tailnetDir: '/home/dev/tailnet' }, loginMs: 1234 };
    expect(calls).toEqual([
      { verb: 'setup', input: [{ local: 'on', tailnet: 'retarget' }], scope },
      { verb: 'add', input: [['web', 'api']], scope },
      { verb: 'remove', input: ['web'], scope },
      { verb: 'status', input: ['web', 'json'], scope },
      { verb: 'doctor', input: [], scope },
      { verb: 'local', input: ['off'], scope },
      { verb: 'lan', input: ['on', ['192.0.2.10', '192.0.2.20']], scope },
      { verb: 'policy', input: [{ apply: true, format: 'json' }], scope },
    ]);
  });

  it.each(['setup', 'add', 'remove', 'status', 'doctor', 'local', 'lan', 'policy'])('fails the %s verb outside a project and names lw-tailnet', async (verb) => {
    const t = await testProject();
    const root = await tempDir();
    const fake = fakeTailnetDeps(t.configDir);
    const specs = tailnetCommands(async () => t.ctx({ root }), () => fake.deps);
    expect(await specs.find((c) => c.name === `dev tailnet ${verb}`)!.run(['web'], {})).toBe(1);
    expect(t.lines.err).toEqual([`lw dev tailnet ${verb}: dev.tailnet.project: ${root} has no launchwright.config.ts, so lw dev tailnet has no project instances. Outside a project, run "lw-tailnet ${verb}".`]);
  });
});
