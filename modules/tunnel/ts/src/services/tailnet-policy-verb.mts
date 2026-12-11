// `policy [--apply] [--json]`: the dev policy, its difference to the live policy, and the write
// of a live policy that holds only dev items.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { loadTailnet, type Tailnet } from './tailnet.mts';
import { secretFile } from './tailnet-machine.mts';
import { devTags, foreignItems, type PolicyChange, policyDifference, type PolicyFile, tailnetPolicy } from './tailnet-policy.mts';
import { globalPolicyFetch, type PolicyFetch, policyApi } from './tailnet-policy-http.mts';

/** `apply` writes a dev-only live policy. `fetch` replaces the global fetch in a test. */
export interface PolicyOptions {
  apply: boolean;
  format: 'text' | 'json';
  fetch?: PolicyFetch;
}

/** `same`: the live policy is the dev policy. `dev-only`: the write may replace it. `foreign`: the write refuses it. */
export type PolicyVerdict = 'same' | 'dev-only' | 'foreign';

/** What `policy --json` prints. `written` is the hash of the policy that `--apply` wrote, else null. */
export interface PolicyReport {
  policy: PolicyFile;
  difference: PolicyChange[];
  verdict: PolicyVerdict;
  foreign: string[];
  written: string | null;
}

const PAGE = 'the Trust credentials page of the admin console of the dev tailnet (Settings, Trust credentials)';

function credentialError(file: string, problem: string, fix: string): LaunchwrightError {
  return new LaunchwrightError('tunnel.tailnet.policy.credential', `The policy credential file ${file} ${problem}. ${fix} The machine key policyCredentialFile names the file.`, {
    context: { file, key: 'policyCredentialFile' },
  });
}

/** The one line of the credential file. Throws `tunnel.tailnet.policy.credential` for a missing, wide or empty file. */
async function readCredential(t: Tailnet, file: string): Promise<string> {
  const found = await secretFile(file, t.host.platform);
  const make = `Make an OAuth client with the scope policy_file (write) on ${PAGE}, and put its secret in that file with mode 0600.`;
  if (found.state === 'missing') throw credentialError(file, 'does not exist', make);
  if (found.state === 'wide') throw credentialError(file, `has mode ${found.mode}`, `Run chmod 600 ${file}.`);
  const text = (await t.readText(file))?.trim();
  if (text === undefined || text === '') throw credentialError(file, 'is empty', make);
  return text;
}

/** The hash of a policy from its ETag, without the weak mark and the quotes. */
const hashOf = (etag: string): string => etag.replace(/^W\//, '').replace(/^"|"$/g, '');

function printText(t: Tailnet, r: PolicyReport, apply: boolean): void {
  if (r.difference.length === 0) t.err('the live policy is the dev policy');
  else {
    t.err('the difference to the live policy ("-" the write removes the item, "+" it adds the item):');
    for (const d of r.difference) t.out(`${d.change} ${d.section} ${d.text}`);
  }
  if (r.verdict === 'foreign') {
    t.err(`the live policy holds items outside the dev set, so "${t.command} policy --apply" refuses it:`);
    for (const item of r.foreign) t.out(`foreign ${item}`);
  } else if (r.written !== null) t.out(`wrote the dev policy: hash ${r.written}`);
  else if (r.verdict === 'dev-only' && !apply) t.err(`the live policy holds only dev items: "${t.command} policy --apply" writes the dev policy`);
}

/**
 * Prints the dev policy and its difference to the live policy. With `apply`, it validates and
 * writes the dev policy when the live one holds only dev items, and throws
 * `tunnel.tailnet.policy.foreign` with each foreign item before any write call otherwise.
 */
export async function policyVerb(t: Tailnet, opts: PolicyOptions): Promise<number> {
  const l = await loadTailnet(t);
  const policy = tailnetPolicy(l.machine.config, l.settings.httpsPorts);
  if (opts.format === 'text') {
    t.err('the dev policy for the tags of the machine file:');
    t.out(JSON.stringify(policy, null, 2));
  }
  const api = await policyApi(opts.fetch ?? globalPolicyFetch, await readCredential(t, l.machine.config.policyCredentialFile));
  const live = await api.read();
  const foreign = foreignItems(live.policy, devTags(l.machine.config));
  const difference = policyDifference(live.policy, policy);
  const verdict: PolicyVerdict = foreign.length > 0 ? 'foreign' : difference.length === 0 ? 'same' : 'dev-only';
  if (opts.apply && verdict === 'foreign') {
    throw new LaunchwrightError(
      'tunnel.tailnet.policy.foreign',
      `The live policy holds items outside the dev set, so no write runs: ${foreign.join('; ')}. Remove them in the admin console, or use a tailnet for dev only.`,
      { context: { foreign } },
    );
  }
  let written: string | null = null;
  if (opts.apply && verdict === 'dev-only') {
    const invalid = await api.validate(policy);
    if (invalid !== undefined) throw new LaunchwrightError('tunnel.tailnet.policy.invalid', `The API refused the dev policy: ${invalid}`, { context: { detail: invalid } });
    written = hashOf(await api.write(policy, live.etag));
  }
  const report: PolicyReport = { policy, difference, verdict, foreign, written };
  if (opts.format === 'json') t.out(JSON.stringify(report, null, 2));
  else printText(t, report, opts.apply);
  return 0;
}
