// `lw dev tailnet setup`: the first run on a machine.
import { type MachineConfig, renderMachineFile } from '@launchwrighthq/tunnel';
import { privateDir, writeAtomic } from './files.mts';
import { loadTailnet, type Tailnet } from './tailnet.mts';
import { localVerb } from './tailnet-access.mts';
import { doctorLines, printDoctor } from './tailnet-doctor.mts';
import { addVerb } from './tailnet-instances.mts';
import { defaultMachine } from './tailnet-machine.mts';

/** The placeholder of the account that owns each tag. The developer puts the own login there. */
export const POLICY_OWNER = '<owner>';

/**
 * The tailnet policy for the tags of the machine config. The developer's devices reach a surface
 * instance and the broker instance. A rented host reaches the broker instance on `brokerPorts`
 * only, and nothing reaches a rented host. The broker can get any HTTPS port of the driver: an
 * open tunnel of its daemon takes the next free one.
 */
export function tailnetPolicy(machine: MachineConfig, brokerPorts: readonly number[]): Record<string, unknown> {
  const { brokerTags, hostTags } = machine.fleet;
  const owned = [...new Set([...machine.tags, ...brokerTags, ...hostTags])];
  return {
    tagOwners: Object.fromEntries(owned.map((tag) => [tag, [POLICY_OWNER]])),
    grants: [
      { src: [POLICY_OWNER], dst: [...new Set([...machine.tags, ...brokerTags])], ip: ['*'] },
      { src: [...hostTags], dst: [...brokerTags], ip: [...new Set(brokerPorts)].map((port) => `tcp:${port}`) },
    ],
  };
}

/** `local`: `on` also turns local access on after the instances join. */
export interface SetupOptions {
  local: 'on' | 'keep';
}

/**
 * `lw dev tailnet setup`: the machine checks, a machine file with each key as a comment when the
 * file is missing, the tailnet policy, then `add` for the project. A second run changes nothing.
 */
export async function setupVerb(t: Tailnet, opts: SetupOptions): Promise<number> {
  if (!printDoctor(t, await doctorLines(t, 'machine'))) return 1;
  const l = await loadTailnet(t);
  if (l.machine.source === null) {
    await privateDir(t.host.machineDir);
    await writeAtomic(l.machine.file, renderMachineFile(defaultMachine(t.host)), 0o600);
    t.c.err(`wrote ${l.machine.file}: each key is a comment with its default`);
  }
  t.c.err(`the tailnet policy for these tags (put the owner in the place of ${POLICY_OWNER}):`);
  t.c.out(JSON.stringify(tailnetPolicy(l.machine.config, l.settings.httpsPorts), null, 2));
  if (l.projectInstances.length === 0) t.c.err('the project config names no tunnelInstance, so no instance joins');
  else {
    const code = await addVerb(t, []);
    if (code !== 0) return code;
  }
  return opts.local === 'on' ? localVerb(t, 'on') : 0;
}
