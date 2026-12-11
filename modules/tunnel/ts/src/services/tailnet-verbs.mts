// The one implementation of each dev tailnet verb. `lw dev tailnet` and `lw-tailnet` both call it.
import type { Tailnet } from './tailnet.mts';
import { lanVerb, localVerb } from './tailnet-access.mts';
import { doctorVerb } from './tailnet-doctor.mts';
import { addVerb, removeVerb, statusVerb } from './tailnet-instances.mts';
import { type PolicyOptions, policyVerb } from './tailnet-policy-verb.mts';
import { type SetupOptions, setupVerb } from './tailnet-setup.mts';

/** Each verb with its input after the command line is parsed. Each gives the exit code. */
export interface TailnetVerbs {
  setup(t: Tailnet, opts: SetupOptions): Promise<number>;
  add(t: Tailnet, names: readonly string[]): Promise<number>;
  remove(t: Tailnet, name: string): Promise<number>;
  status(t: Tailnet, name: string | undefined, format: 'text' | 'json'): Promise<number>;
  doctor(t: Tailnet): Promise<number>;
  local(t: Tailnet, state: string | undefined): Promise<number>;
  lan(t: Tailnet, state: string | undefined, values: readonly string[]): Promise<number>;
  policy(t: Tailnet, opts: PolicyOptions): Promise<number>;
}

export const tailnetVerbs: TailnetVerbs = {
  setup: setupVerb,
  add: addVerb,
  remove: removeVerb,
  status: statusVerb,
  doctor: doctorVerb,
  local: localVerb,
  lan: lanVerb,
  policy: policyVerb,
};
