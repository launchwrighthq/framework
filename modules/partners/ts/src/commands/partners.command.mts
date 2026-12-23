// `lw partners repair [--tenant <id>] [--payment <id>] [--move] [--pay --confirm]`: lists what old merges, owner
// changes and currencies left behind. It writes only with a flag.
import { messageOf, type Token } from '@launchwrighthq/kernel';
import { parseCommandArgs, runCommand, UsageError } from '@launchwrighthq/kernel/args';
import { PARTNER_REPAIR, type PartnerRepair, type UnpaidPayment, type UnpaidReason } from '../services/merge-repair.mts';
import type { StrandedAccount } from '../services/merge-repair-rows.mts';

export interface PartnersCommandOptions {
  /** The booted app. `lw` passes it, because the spec sets `app: 'boot'`. */
  app: { get<T>(token: Token<T>): T };
  out: (line: string) => void;
  err: (line: string) => void;
}

const USAGE = [
  'usage: lw partners repair [--tenant <id>]   list the rows of closed accounts and the payments that earned nothing',
  '       lw partners repair --move            move the rows to the kept accounts',
  '       lw partners repair --pay --confirm   add the missing ledger lines of past payments',
  '       --payment <id>                       take this payment alone, also one that is older than a merge of its user',
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const REASONS: Record<UnpaidReason, string> = {
  currency: 'another currency than the partner',
  owner_change: 'the partner changed its owner',
  merge: 'a merge of accounts',
};

const accountLine = (a: StrandedAccount): string =>
  `account ${a.from} -> ${a.into}: ${Object.entries(a.rows)
    .map(([name, n]) => `${n} ${name}`)
    .join(', ')}`;

function paymentLine(p: UnpaidPayment): string {
  const share = p.shareMinor === null ? 'no rate yet' : `share ${p.shareMinor} ${p.currency}`;
  const wait = p.waitsForMove ? ', needs --move first' : '';
  const old = p.beforeMerge ? ', older than a merge of its user: check it, then name it with --payment' : '';
  return `payment ${p.share.paymentId} of ${p.share.settledAt.toISOString().slice(0, 10)}, partner ${p.slug}: ${p.share.priceMinor} ${p.share.currency}, ${share} (${REASONS[p.reason]}${old}${wait})`;
}

/** Lists the closed accounts and, with `move`, moves their rows. False when one stays. */
async function accounts(repair: PartnerRepair, tenantId: string | undefined, move: boolean, opts: PartnersCommandOptions): Promise<boolean> {
  const found = await repair.stranded(tenantId);
  opts.out(`${found.length} closed accounts with rows`);
  for (const a of found) {
    const refusal = move ? null : await repair.refusal(a);
    opts.out(`  ${accountLine(a)}${refusal === null ? '' : ` (cannot move: ${refusal})`}`);
  }
  if (!move) return true;
  const { moved, blocked, failed } = await repair.move(found);
  for (const b of blocked) opts.err(`not moved: account ${b.account.from}: ${b.reason}`);
  for (const f of failed) opts.err(`failed: account ${f.item.from}: ${messageOf(f.cause)}`);
  opts.out(`moved the rows of ${moved.length} accounts`);
  return blocked.length === 0 && failed.length === 0;
}

/** Lists the payments and, with `pay`, adds their lines. False when one failed. */
async function payments(repair: PartnerRepair, q: { tenantId: string | undefined; paymentId: string | undefined; pay: boolean }, opts: PartnersCommandOptions): Promise<boolean> {
  const list = await repair.unpaid(q.tenantId);
  if (list === null) {
    opts.out('the app runs no payments module, so no payment was read');
    return true;
  }
  const found = q.paymentId === undefined ? list.payments : list.payments.filter((p) => p.share.paymentId === q.paymentId);
  if (q.paymentId !== undefined && found.length === 0) {
    opts.err(`payment ${q.paymentId} is not in the list of payments that earned nothing`);
    return false;
  }
  opts.out(`${found.length} payments that earned nothing, amounts in minor units before refunds`);
  for (const p of found) opts.out(`  ${paymentLine(p)}`);
  if (list.other > 0 && q.paymentId === undefined) opts.out(`${list.other} more payments miss a share for another reason, the repair leaves them`);
  if (!q.pay) return true;
  const { paid, waiting, skipped, failed } = await repair.pay(found, { named: new Set(q.paymentId === undefined ? [] : [q.paymentId]) });
  for (const f of failed) opts.err(`failed: payment ${f.item.share.paymentId}: ${messageOf(f.cause)}`);
  opts.out(`paid ${paid.length} payments, ${waiting.length} wait for a rate, ${skipped.length} skipped`);
  return failed.length === 0;
}

async function repairCommand(args: string[], opts: PartnersCommandOptions): Promise<number> {
  const { positionals, values, switches } = parseCommandArgs({ values: ['tenant', 'payment'], switches: ['move', 'pay', 'confirm'] }, args);
  const [sub, ...rest] = positionals;
  if (sub !== 'repair' || rest.length > 0) throw new UsageError(sub === undefined ? 'no subcommand' : `unknown subcommand ${positionals.join(' ')}`);
  if (switches.has('pay') !== switches.has('confirm')) throw new UsageError('--pay adds past money to the ledger, so it needs --confirm, and --confirm needs --pay');
  if (values.tenant !== undefined && !UUID.test(values.tenant)) throw new UsageError(`${values.tenant} is not a tenant id`);
  if (values.payment !== undefined && !UUID.test(values.payment)) throw new UsageError(`${values.payment} is not a payment id`);
  if (values.payment !== undefined && switches.has('move')) throw new UsageError('--payment names one payment and --move takes accounts, so run them apart');
  const repair = opts.app.get(PARTNER_REPAIR);
  const [move, pay] = [switches.has('move'), switches.has('pay')];
  const moved = await accounts(repair, values.tenant, move, opts);
  const paid = await payments(repair, { tenantId: values.tenant, paymentId: values.payment, pay }, opts);
  if (!move && !pay) opts.out('nothing was changed: --move moves the rows, --pay --confirm adds the lines');
  return moved && paid ? 0 : 1;
}

/** The command spec. The CLI registers it under its name and boots the app. `run` returns the exit code. */
export const partnersCommand = {
  name: 'partners',
  summary: 'Repair the partner rows and earnings that old account merges left behind',
  app: 'boot' as const,
  run: (args: string[], opts: PartnersCommandOptions): Promise<number> => runCommand(() => repairCommand(args, opts), { err: opts.err, lines: USAGE, prefix: 'lw partners: ' }),
};

export default partnersCommand;
