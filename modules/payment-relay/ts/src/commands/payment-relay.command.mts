import { userInfo } from 'node:os';
import { CONFIG, LaunchwrightError, type Token } from '@launchwrighthq/kernel';
import { parseCommandArgs, runCommand, UsageError } from '@launchwrighthq/kernel/args';
import type { RelayConfig } from '../config.mts';
import { PAYMENT_RELAY } from '../tokens.mts';

interface Options {
  app: { get<T>(token: Token<T>): T };
  out(line: string): void;
  err(line: string): void;
}

const usage = [
  'lw payment-relay plans --store <name> --product <key> [--consumer <name>] [--plan <key>] [--connection <name>]',
  'lw payment-relay routes --store <name> [--consumer <name>] [--product <key>] [--plan <key>] [--connection <name>]',
  'lw payment-relay status --store <name>',
  'lw payment-relay recover --store <name> --id <id> --candidate <provider-reference> [--request-key <saved-key>]',
  'lw payment-relay replay --store <name> --id <id> --kind receipt|delivery',
  'To apply a preview add --apply --expected <preview-hash> --reason <text>.',
];

const filters = ['consumer', 'product', 'plan', 'connection'] as const;
const flags = { plans: filters, routes: filters, status: [], recover: ['id', 'candidate', 'request-key'], replay: ['id', 'kind'] } as const;

function parse(args: string[]) {
  const [action, ...rest] = args;
  if (action !== 'plans' && action !== 'routes' && action !== 'status' && action !== 'recover' && action !== 'replay') {
    throw new UsageError('Choose a relay command.');
  }
  const { values, switches, positionals } = parseCommandArgs(
    {
      values: ['store', 'expected', 'reason', ...flags[action]],
      switches: ['apply', 'json'],
    },
    rest,
  );
  const { store, kind, 'request-key': requestKey, ...options } = values;
  if (!store || positionals.length || Object.values(values).some((value) => !value?.trim())) {
    throw new UsageError('Supply a store and a value for each option.');
  }
  if (action === 'plans' && !options.product) throw new UsageError('Select a product.');
  if (action === 'recover' && (!options.id || !options.candidate)) throw new UsageError('Supply a record and a candidate.');
  if (action === 'replay' && (!options.id || (kind !== 'receipt' && kind !== 'delivery'))) throw new UsageError('Select a receipt or a delivery.');
  const apply = switches.has('apply');
  if (apply && (action === 'status' || !options.expected || !options.reason)) throw new UsageError('This change needs a preview hash and reason.');
  if (!apply && (options.expected || options.reason)) throw new UsageError('A preview takes no hash or reason.');
  return { action, store, apply, ...options, ...(requestKey ? { requestKey } : {}), ...(kind === 'receipt' || kind === 'delivery' ? ({ kind } as const) : {}) } as const;
}

function operator(config: RelayConfig, store: string) {
  const login = userInfo().username;
  const { operators, stores } = config;
  const userId = operators && Object.hasOwn(operators, login) && operators[login];
  const tenantId = Object.hasOwn(stores, store) && stores[store]?.tenantId;
  if (!userId || !tenantId) throw new LaunchwrightError('payment-relay.denied', 'No operator for this store.');
  return { userId, tenantId };
}

export const paymentRelayCommand = {
  name: 'payment-relay',
  summary: 'Preview store changes, inspect payments and retry delivery',
  app: 'boot' as const,
  async run(args: string[], opts: Options): Promise<number> {
    return runCommand(
      async () => {
        const input = parse(args);
        try {
          const actor = operator(opts.app.get(CONFIG).section<RelayConfig>('paymentRelay'), input.store);
          const result = await opts.app.get(PAYMENT_RELAY).command(actor, input);
          opts.out(JSON.stringify(result, (_, value: unknown) => (typeof value === 'bigint' ? String(value) : value)));
          return 0;
        } catch (cause) {
          if (cause instanceof LaunchwrightError) throw cause;
          throw new LaunchwrightError('payment-relay.command', 'Cannot run this command.', { cause });
        }
      },
      { err: opts.err, lines: usage, format: (error) => error.code },
    );
  },
};

export default paymentRelayCommand;
