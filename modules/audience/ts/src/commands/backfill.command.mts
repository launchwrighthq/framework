// `lw audience backfill [--tenant <id>]`: classifies every user that has no acquisition record from
// the visitor row that the user became, 1000 users per transaction.
import type { Token } from '@launchwrighthq/kernel';
import { parseCommandArgs, runCommand, UsageError } from '@launchwrighthq/kernel/args';
import type { AcquisitionService } from '../services/acquisitions.mts';
import { ACQUISITIONS } from '../tokens.mts';
import { SEO_BACKFILL_USAGE, seoBackfill } from './seo-backfill.mts';

export interface AudienceCommandOptions {
  /** The booted app. `lw` passes it, because the spec sets `app: 'boot'`. */
  app: { get<T>(token: Token<T>): T };
  out: (line: string) => void;
  err: (line: string) => void;
}

const USAGE = ['usage: lw audience backfill [--tenant <id>]   classify the users that have no acquisition record', ...SEO_BACKFILL_USAGE];

async function backfill(acquisitions: AcquisitionService, tenantId: string | undefined, opts: AudienceCommandOptions): Promise<number> {
  const report = await acquisitions.backfill({ ...(tenantId === undefined ? {} : { tenantId }), onBatch: (n) => opts.out(`batch: ${n} users`) });
  opts.out(`classified ${report.written} users in ${report.batches} batches, ${report.noVisitor} with no visitor row (direct, rule backfill)`);
  return 0;
}

/** The command spec. The CLI registers it under its name and boots the app. `run` returns the exit code. */
export const audienceCommand = {
  name: 'audience',
  summary: 'Classify the acquisition of existing users, and import the search console history',
  app: 'boot' as const,
  async run(args: string[], opts: AudienceCommandOptions): Promise<number> {
    if (args[0] === 'seo') return seoBackfill(args.slice(1), opts);
    return runCommand(
      async () => {
        const parsed = parseCommandArgs({ values: ['tenant'] }, args);
        const [sub, ...rest] = parsed.positionals;
        if (sub !== 'backfill' || rest.length > 0) throw new UsageError(sub === undefined ? 'no subcommand' : `unknown subcommand ${[sub, ...rest].join(' ')}`);
        return backfill(opts.app.get(ACQUISITIONS), parsed.values.tenant, opts);
      },
      { err: opts.err, lines: USAGE, prefix: 'lw audience: ', format: (e) => `lw audience: ${e.message}` },
    );
  },
};

export default audienceCommand;
