// `lw analytics ga4 validate`: one catalogue event at the GA4 validation endpoint of each tag.
import { type App, LaunchwrightError } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { ga4Events } from '../ga4/events.mts';
import { ga4Registry } from '../ga4/services/catalogue.mts';
import type { Ga4Service } from '../services/ga4.mts';
import { GA4 } from '../tokens.mts';

export interface AnalyticsCommandOptions {
  /** The project's app, booted with the analytics provider. */
  app: App;
  out: (line: string) => void;
  err: (line: string) => void;
}

const USAGE = [
  'usage: lw analytics ga4 validate [--event <name>] [--params <json>] [--json]',
  '       send one catalogue event (default page_view) to the GA4 validation endpoint of each tag with an apiSecret',
];

function usage(opts: AnalyticsCommandOptions, problem?: string): number {
  if (problem) opts.err(problem);
  for (const line of USAGE) opts.err(line);
  return 2;
}

interface ValidateFlags {
  event: string;
  params: Record<string, unknown>;
  json: boolean;
}

function flags(args: string[]): ValidateFlags {
  const parsed = parseCommandArgs({ values: ['event', 'params'], switches: ['json'] }, args);
  if (parsed.positionals.length > 0) throw new UsageError(`unknown argument ${parsed.positionals[0]}`);
  let params: unknown = {};
  if (parsed.values.params !== undefined) {
    try {
      params = JSON.parse(parsed.values.params);
    } catch (cause) {
      if (!(cause instanceof SyntaxError)) throw cause;
      throw new UsageError('--params must be a JSON object');
    }
  }
  if (params === null || typeof params !== 'object' || Array.isArray(params)) throw new UsageError('--params must be a JSON object');
  return { event: parsed.values.event ?? ga4Events.page_view.name, params: params as Record<string, unknown>, json: parsed.switches.has('json') };
}

/** Exit 0 when every tag takes the event, 1 on a validation message or a refused event. */
async function validate(args: string[], opts: AnalyticsCommandOptions): Promise<number> {
  let f: ValidateFlags;
  try {
    f = flags(args);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    return usage(opts, err.message);
  }
  const ga4 = opts.app.get(GA4);
  if (ga4.sendingTags().length === 0) {
    opts.err('analytics.ga4: no ga4 tag has an apiSecret, so no tag can be validated');
    return 1;
  }
  let results: Awaited<ReturnType<Ga4Service['validateEvent']>>;
  try {
    results = await ga4.validateEvent({ name: ga4Registry.get(f.event) ?? f.event, params: f.params });
  } catch (err) {
    if (!(err instanceof LaunchwrightError) || !err.code.startsWith('analytics.ga4.')) throw err;
    opts.err(`${err.code}: ${err.message}`);
    return 1;
  }
  if (f.json) opts.out(JSON.stringify({ event: f.event, tags: results }, null, 2));
  else {
    for (const r of results) {
      if (r.messages.length === 0) opts.out(`${r.tag} ${f.event}: no validation message`);
      for (const m of r.messages) opts.out(`${r.tag} ${f.event}: ${m.fieldPath || '(request)'} ${m.description} (${m.validationCode})`);
    }
  }
  return results.some((r) => r.messages.length > 0) ? 1 : 0;
}

/**
 * The command spec. The CLI registers it under its name. `run` returns the exit code: 0 no
 * validation message, 1 a message or a refused event, 2 a usage error.
 */
export const analyticsCommand = {
  name: 'analytics',
  summary: 'Check GA4 events at the validation endpoint',
  app: 'boot' as const,
  async run(args: string[], opts: AnalyticsCommandOptions): Promise<number> {
    const [group, subcommand, ...rest] = args;
    if (group === 'ga4' && subcommand === 'validate') return validate(rest, opts);
    return usage(opts);
  },
};

export default analyticsCommand;
