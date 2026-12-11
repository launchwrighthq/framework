// `lw-tailnet policy [--apply] [--json]`: the dev policy of the dev tailnet.
import { UsageError } from '@launchwrighthq/kernel/args';
import type { PolicyFetch } from '../services/tailnet-policy-http.mts';
import { tailnetVerbs } from '../services/tailnet-verbs.mts';
import type { TailnetCommand } from './lw-tailnet.mts';

const USAGE = '[--apply] [--json]';

/** The `policy` entry of the dispatch table. `fetch` replaces the global fetch in a test. */
export function policyCommand(fetch?: PolicyFetch): TailnetCommand {
  return {
    usage: USAGE,
    summary: 'Print the dev policy and its difference to the live policy; --apply writes it when the live policy holds only dev items',
    switches: ['apply', 'json'],
    run: (t, a) => {
      if (a.positionals.length > 0) throw new UsageError(`usage: ${t.command} policy ${USAGE}`);
      return tailnetVerbs.policy(t, { apply: a.switches.has('apply'), format: a.switches.has('json') ? 'json' : 'text', ...(fetch === undefined ? {} : { fetch }) });
    },
  };
}
