// `setup`: the first run on a machine.
import { checkInstanceNames, loadTailnet, loadWith, machineScope, type Tailnet } from './tailnet.mts';
import { localVerb } from './tailnet-access.mts';
import { recordTailnet, type TailnetRecord, writeFirstMachine } from './tailnet-adopt.mts';
import { doctorLines, printDoctor } from './tailnet-doctor.mts';
import { type AddedInstance, addWith } from './tailnet-instances.mts';
import { tailnetPolicy } from './tailnet-policy.mts';

/**
 * `local`: `on` also turns local access on after the instances join. `instances`: the names to add;
 * none adds each instance of a project. `tailnet`: `retarget` moves machine key `tailnet` to the
 * suffix of the instances. Default `keep`.
 */
export interface SetupOptions {
  local: 'on' | 'keep';
  instances?: readonly string[];
  tailnet?: TailnetRecord;
}

/**
 * `setup [instance...]`: the machine checks, the machine file when it is missing (adopted from the
 * instances that run, else each key as a comment), the tailnet policy, then `add` for the named
 * instances, or for each instance of a project. Then it writes machine key `tailnet` when the file
 * has none. A second run changes nothing.
 */
export async function setupVerb(t: Tailnet, opts: SetupOptions): Promise<number> {
  const names = opts.instances ?? [];
  const mode = opts.tailnet ?? 'keep';
  checkInstanceNames(names);
  if (!printDoctor(t, await doctorLines(t, 'machine'))) return 1;
  let l = await loadTailnet(t);
  if (l.machine.source === null) l = await loadWith(t, await writeFirstMachine(t, l));
  t.err(`the dev policy for these tags ("${t.command} policy --apply" writes it):`);
  t.out(JSON.stringify(tailnetPolicy(l.machine.config, l.settings.httpsPorts), null, 2));
  let joined: AddedInstance[] = [];
  if (names.length === 0 && (machineScope(t) || l.scoped.length === 0)) {
    t.err(machineScope(t) ? `no instance named, so no instance joins: run "${t.command} add <instance>"` : 'the project config names no tunnelInstance, so no instance joins');
  } else {
    const result = await addWith(t, l, names, mode === 'retarget' ? undefined : l.machine.config.tailnet);
    if (result.code !== 0) return result.code;
    joined = result.added;
  }
  await recordTailnet(t, l, joined, mode);
  return opts.local === 'on' ? localVerb(t, 'on') : 0;
}
