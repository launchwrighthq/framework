import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FAMILIES_PATH, FIXTURE_PATHS } from '../support/paths.mts';

/** The tests folder sits outside the package, so it loads the package's dev dependencies through the package. */
const requireFromPackage = createRequire(join(import.meta.dirname, '../../package.json'));

interface Ajv {
  addVocabulary(keywords: string[]): void;
  addSchema(schema: object): void;
  validate(schema: string | object, data: unknown): boolean | Promise<unknown>;
  errorsText(): string;
}

const { Ajv2020 } = requireFromPackage('ajv/dist/2020') as { Ajv2020: new (options: object) => Ajv };
const { parse } = requireFromPackage('smol-toml') as { parse: (text: string) => unknown };

const CONTRACTS = join(import.meta.dirname, '../../../../../contracts');
const ANNOTATIONS = ['x-table', 'x-sql', 'x-indexes', 'x-states', 'x-terminal', 'x-transitions', 'x-rules'];
/** Folders of data that is not a JSON Schema: the operations lists and the drift vectors. */
const DATA_FOLDERS = new Set(['operations', 'drift']);

function jsonFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return directory === CONTRACTS && DATA_FOLDERS.has(entry.name) ? [] : jsonFiles(path);
    return entry.name.endsWith('.json') ? [path] : [];
  });
}

const read = (path: string): Record<string, any> => JSON.parse(readFileSync(path, 'utf8'));

/** One entry of `x-transitions`. A `from` of null means that no row exists yet. */
interface Transition {
  from: string | null;
  to: string;
  by: string;
  when: string;
  sets: string;
}
const schemas = jsonFiles(CONTRACTS).map((path) => ({ name: relative(CONTRACTS, path), schema: read(path) }));

function compiler(): Ajv {
  const ajv = new Ajv2020({ strict: true, allErrors: true, validateFormats: false });
  ajv.addVocabulary(ANNOTATIONS);
  for (const { schema } of schemas) ajv.addSchema(schema);
  return ajv;
}

const ajv = compiler();
const validate = (name: string, value: unknown): boolean => ajv.validate(`https://launchwright.dev/contracts/${name}`, value) as boolean;

describe('contracts/', () => {
  it('holds every contract that the env module ships', () => {
    expect(schemas.map((item) => item.name).sort()).toEqual([
      'config.schema.json',
      'env.schema.json',
      'events/api.json',
      'events/approvals.json',
      'events/audience.json',
      'events/auth.json',
      'events/broadcasts.json',
      'events/config.json',
      'events/envelope.schema.json',
      'events/gpu.json',
      'events/llm.json',
      'events/lora.json',
      'events/mail.json',
      'events/notify.json',
      'events/partners.json',
      'events/payments.json',
      'events/proxy.json',
      'events/queue.json',
      'events/ratelimit.json',
      'events/rbac.json',
      'events/referrals.json',
      'events/telegram.json',
      'events/tenancy.json',
      'events/userbots.json',
      'events/webhooks.json',
      'jobs/effects.json',
      'jobs/states.json',
      'jobs/table.json',
      'lab/answer.schema.json',
      'lab/meta.schema.json',
      'lab/run.schema.json',
      'llm-routing.schema.json',
      'storage-keys.schema.json',
    ]);
  });

  it.each(schemas.map((item) => [item.name] as const))('%s compiles in strict mode, and each example is valid', (name) => {
    const { schema } = schemas.find((item) => item.name === name)!;
    expect(schema.$id).toBe(`https://launchwright.dev/contracts/${name}`);
    for (const example of schema.examples ?? []) expect(validate(name, example), ajv.errorsText()).toBe(true);
  });

  it('env: each fixture env.toml is valid, and a bad one is not', () => {
    for (const path of [...FIXTURE_PATHS, FAMILIES_PATH]) expect(validate('env.schema.json', parse(readFileSync(path, 'utf8'))), path).toBe(true);
    expect(validate('env.schema.json', { families: { BOT_TOKEN: { type: 'string' } } })).toBe(false);
    expect(validate('env.schema.json', { families: { 'BOT_<SLUG>': { members: ['lower'] } } })).toBe(false);
    expect(validate('env.schema.json', { keys: { lower: {} } })).toBe(false);
    expect(validate('env.schema.json', { keys: { A: { type: 'number' } } })).toBe(false);
    expect(validate('env.schema.json', { keys: { A: { block: 'Server:' } } })).toBe(false);
    expect(validate('env.schema.json', { keys: { A: { block: 'One two three four' } } })).toBe(false);
    expect(validate('env.schema.json', { environments: { local: { A: 1 } } })).toBe(false);
    expect(validate('env.schema.json', { keys: { A: { apps: ['admin', 'reports.worker'] } } })).toBe(true);
    expect(validate('env.schema.json', { keys: { A: { apps: ['a.b.c'] } } })).toBe(false);
    for (const scope of ['app', 'operator', 'both', 'tool']) expect(validate('env.schema.json', { keys: { A: { scope } }, families: { 'B_<N>': { scope } } })).toBe(true);
    expect(validate('env.schema.json', { keys: { A: { scope: 'ci' } } })).toBe(false);
    expect(validate('env.schema.json', { keys: { A: { example: '3000', launcher: true } }, families: { 'B_<N>': { example: 'x', launcher: false } } })).toBe(true);
    expect(validate('env.schema.json', { keys: { A: { launcher: 'yes' } } })).toBe(false);
    expect(validate('env.schema.json', { keys: { A: { example: 'a\nb' } } })).toBe(false);
    expect(validate('env.schema.json', { keys: { A: { environments: ['production', 'eu-west'] } }, families: { 'B_<N>': { environments: ['local'] } } })).toBe(true);
    for (const environments of [[], ['Production'], 'production']) expect(validate('env.schema.json', { keys: { A: { environments } } }), JSON.stringify(environments)).toBe(false);
  });

  it('jobs/table: has exactly the job columns, each with an SQL type', () => {
    const table = read(join(CONTRACTS, 'jobs/table.json'));
    const columns = [
      'id', 'kind', 'payload', 'state', 'priority', 'run_at', 'attempts', 'max_attempts', 'lease_owner',
      'lease_until', 'last_error', 'dedupe_key', 'tenant_id', 'created_at', 'updated_at', 'lease_losses',
      'cancel_requested_at', 'paused_from', 'result', 'generation', 'state_data', 'affinity', 'notify', 'trace',
    ];
    expect(Object.keys(table.properties)).toEqual(columns);
    expect(table.required).toEqual(columns);
    for (const column of columns) expect(table.properties[column]['x-sql']?.type, column).toBeTypeOf('string');
    const row = {
      id: '0193a5f4-7c1e-7b2a-9d3e-5f6a7b8c9d0e', kind: 'mail.send', payload: { to: 'u1' }, state: 'queued',
      priority: 0, run_at: '2026-11-11T12:00:00Z', attempts: 0, max_attempts: 5, lease_owner: null, lease_until: null,
      last_error: null, dedupe_key: null, tenant_id: null, created_at: '2026-11-11T12:00:00Z', updated_at: '2026-11-11T12:00:00Z',
      lease_losses: 0, cancel_requested_at: null, paused_from: null, result: null, generation: 0, state_data: null, affinity: null, notify: null, trace: null,
    };
    expect(validate('jobs/table.json', row), ajv.errorsText()).toBe(true);
    expect(validate('jobs/table.json', { ...row, state: 'paused', paused_from: 'failed' }), ajv.errorsText()).toBe(true);
    expect(validate('jobs/table.json', { ...row, state: 'succeeded', result: { postId: 'p1' } }), ajv.errorsText()).toBe(true);
    expect(validate('jobs/table.json', { ...row, state: 'stopped' })).toBe(false);
    expect(validate('jobs/table.json', { ...row, paused_from: 'running' })).toBe(false);
    expect(validate('jobs/table.json', { ...row, kind: 'send' })).toBe(false);
    expect(validate('jobs/table.json', { ...row, state_data: { cursor: 3 }, affinity: 'gpu' }), ajv.errorsText()).toBe(true);
    expect(validate('jobs/table.json', { ...row, affinity: '' })).toBe(false);
    expect(validate('jobs/table.json', { ...row, notify: 'call.ended:7' }), ajv.errorsText()).toBe(true);
    expect(validate('jobs/table.json', { ...row, notify: '' })).toBe(false);
  });

  it('jobs/table: the dedupe index covers every state that is not terminal', () => {
    const states = read(join(CONTRACTS, 'jobs/states.json'));
    const dedupe = read(join(CONTRACTS, 'jobs/table.json'))['x-indexes'].find((index: { name: string }) => index.name === 'jobs_dedupe');
    const live = states.enum.filter((state: string) => !states['x-terminal'].includes(state));
    expect(dedupe.where).toBe(`dedupe_key IS NOT NULL AND state IN (${live.map((state: string) => `'${state}'`).join(', ')})`);
  });

  it('jobs/states: transitions name known states, and only an operator leaves a terminal state', () => {
    const states = read(join(CONTRACTS, 'jobs/states.json'));
    expect(states.enum).toEqual(['queued', 'running', 'succeeded', 'failed', 'dead', 'cancelled', 'waiting', 'paused']);
    expect(Object.keys(states['x-states'])).toEqual(states.enum);
    for (const transition of states['x-transitions']) {
      expect(states.enum).toContain(transition.from);
      expect(states.enum).toContain(transition.to);
    }
    const fromTerminal = states['x-transitions'].filter((transition: { from: string }) => states['x-terminal'].includes(transition.from));
    expect(fromTerminal.map((transition: { by?: string }) => transition.by)).toEqual(fromTerminal.map(() => 'operator'));
    const reachable = new Set(['queued', ...states['x-transitions'].map((transition: { to: string }) => transition.to)]);
    expect([...reachable].sort()).toEqual([...states.enum].sort());
  });

  it('jobs/states: a sweep of a lost lease spends no attempt and counts the loss', () => {
    const states = read(join(CONTRACTS, 'jobs/states.json'));
    const sweeps: Transition[] = states['x-transitions'].filter((t: Transition) => t.from === 'running' && t.by === 'sweeper');
    expect(sweeps.map((t) => t.to).sort()).toEqual(['dead', 'dead', 'queued', 'waiting', 'waiting']);
    for (const sweep of sweeps) expect(sweep.sets, sweep.when).toContain('lease_losses = lease_losses + 1');
    for (const sweep of sweeps.filter((t) => t.to !== 'dead')) expect(sweep.sets, sweep.when).toContain('attempts = attempts - 1');
    expect(sweeps.find((t) => t.to === 'dead' && t.when.includes('maxLeaseLosses'))?.sets).toContain("last_error = 'lease lost <n> times'");
    expect(states['x-rules'].leaseLoss).toMatchObject({ maxLeaseLosses: 3, onLeaseLoss: 'retry', modes: ['retry', 'hold', 'fail'] });
  });

  it('jobs/states: only an operator pauses a job and resumes it to its earlier state', () => {
    const transitions: Transition[] = read(join(CONTRACTS, 'jobs/states.json'))['x-transitions'];
    const pause = transitions.filter((t) => t.to === 'paused');
    expect(pause.map((t) => [t.from, t.by, t.sets.split('.')[0]])).toEqual(
      ['queued', 'failed', 'waiting'].map((from) => [from, 'operator', `paused_from = '${from}'`]),
    );
    const resume = transitions.filter((t) => t.from === 'paused' && t.to !== 'cancelled');
    expect(resume.map((t) => [t.to, t.by, t.when])).toEqual(['queued', 'failed', 'waiting'].map((to) => [to, 'operator', `resume and paused_from = '${to}'`]));
    expect(transitions.filter((t) => t.from === 'paused').every((t) => t.sets.startsWith('paused_from = null'))).toBe(true);
  });

  it('jobs/states: each move to a claimable state adds 1 to generation', () => {
    const transitions: Transition[] = read(join(CONTRACTS, 'jobs/states.json'))['x-transitions'];
    const claimable = transitions.filter((t) => t.to === 'queued' || t.to === 'failed');
    expect(claimable.length).toBeGreaterThan(0);
    for (const t of claimable) expect(t.sets, `${t.from} -> ${t.to} by ${t.by}`).toContain('generation = generation + 1');
  });

  it('jobs/effects: holds exactly the transitions of the effect ledger', () => {
    const effects = read(join(CONTRACTS, 'jobs/effects.json'));
    expect(effects.enum).toEqual(['reserved', 'submitted', 'confirmed', 'failed', 'uncertain']);
    expect(Object.keys(effects['x-states'])).toEqual(effects.enum);
    expect(effects['x-terminal']).toEqual(['confirmed']);
    const rows = effects['x-transitions'].map((t: Transition) => `${t.from ?? 'none'} > ${t.to} by ${t.by}`);
    expect(rows).toEqual([
      'none > reserved by producer',
      'none > submitted by worker',
      'reserved > submitted by worker',
      'failed > submitted by worker',
      'submitted > confirmed by worker',
      'submitted > failed by worker',
      'submitted > uncertain by worker',
      'submitted > uncertain by sweeper',
      'submitted > submitted by worker',
      'uncertain > submitted by worker',
      'uncertain > confirmed by worker',
      'uncertain > confirmed by reconciler',
      'uncertain > failed by reconciler',
      'uncertain > confirmed by operator',
      'uncertain > failed by operator',
    ]);
  });

  it('jobs/effects: no transition leaves confirmed, and a worker never fails an uncertain effect', () => {
    const effects = read(join(CONTRACTS, 'jobs/effects.json'));
    const transitions: Transition[] = effects['x-transitions'];
    expect(transitions.filter((t) => t.from === 'confirmed')).toEqual([]);
    expect(transitions.filter((t) => t.from === 'uncertain' && t.to === 'failed' && t.by === 'worker')).toEqual([]);
    expect(new Set(transitions.filter((t) => t.to === 'submitted').map((t) => t.by))).toEqual(new Set(['worker']));
    expect(effects['x-rules'].start.actions.map((action: { row: string }) => action.row)).toEqual([
      'confirmed', 'submitted or uncertain', 'submitted or uncertain', 'none, reserved or failed',
    ]);
    expect(effects['x-rules'].reconcile).toMatchObject({ reconcileSeconds: 30, maxChecks: 10, escalationEvent: 'queue.effect.escalated' });
    expect(effects['x-rules'].retention.effectsDays).toBe(30);
  });

  it('config: a key takes plain, {name} and prefix_{name} segments', () => {
    const entry = (key: string): boolean =>
      validate('config.schema.json', { version: 1, entries: [{ key, module: 'abuse', scope: 'global', schema: { type: 'integer' }, summary: 'One limit' }] });
    for (const good of ['abuse.signup_limit', 'abuse.share.{provider}', 'abuse.limit_{action}', 'abuse.limit_{action}.per_{window}']) expect(entry(good), good).toBe(true);
    for (const bad of ['abuse', 'abuse.limit{action}', 'abuse.{Action}', 'abuse._{action}', 'abuse.limit_{action}_max', 'abuse.Limit_{action}']) expect(entry(bad), bad).toBe(false);
  });

  it('config: a family entry restricts its parts to lists of lower-case values', () => {
    const entry = (parts: unknown): boolean =>
      validate('config.schema.json', { version: 1, entries: [{ key: 'abuse.limit_{action}', module: 'abuse', scope: 'global', schema: { type: 'integer' }, summary: 'One limit', parts }] });
    expect(entry({ action: ['signup', 'login-retry'] }), ajv.errorsText()).toBe(true);
    for (const bad of [{ action: [] }, { action: ['Signup'] }, { action: ['a', 'a'] }, { Action: ['signup'] }, { action: 'signup' }]) expect(entry(bad), JSON.stringify(bad)).toBe(false);
  });

  it('llm-routing: the chain syntax', () => {
    const chain = (value: string): boolean => validate('llm-routing.schema.json', { tasks: { summarize: value } });
    for (const good of ['anthropic', 'anthropic:claude-opus-4-8', 'openrouter:meta/llama-4:nothink', 'local::json,nothink|anthropic', 'a|b|c|d|e|f|g|h']) {
      expect(chain(good), good).toBe(true);
    }
    for (const bad of ['', 'Anthropic', 'a||b', 'a|', 'a:b:c:d', 'a b', 'a:b:Flag', 'a|b|c|d|e|f|g|h|i']) {
      expect(chain(bad), bad).toBe(false);
    }
  });

  it('storage-keys: templates and keys', () => {
    const template = (value: string): boolean =>
      validate('storage-keys.schema.json', { templates: { media: { template: value, visibility: 'private' } } });
    expect(template('{tenant}/{module}/{id}/poster.jpg')).toBe(true);
    expect(template('{tenant}/{user}/poster.jpg')).toBe(true);
    expect(template('{tenant}/{User}/poster.jpg')).toBe(false);
    expect(template('/abs/poster.jpg')).toBe(false);
    expect(template('{tenant}/Exports/Q4_Report.CSV')).toBe(true);
    expect(template('{tenant}/My Exports/a.csv')).toBe(false);
    expect(template('shared/{id}/a.jpg')).toBe(false);
    const scoped = (value: string, scope: string): boolean =>
      validate('storage-keys.schema.json', { templates: { media: { template: value, visibility: 'private', scope } } });
    expect(scoped('Assets/{id}/logo.svg', 'global')).toBe(true);
    expect(scoped('assets/{id}/logo.svg', 'tenant')).toBe(false);
    expect(scoped('{tenant}/logo.svg', 'region')).toBe(false);
    const key = (value: string): boolean => ajv.validate({ $ref: 'https://launchwright.dev/contracts/storage-keys.schema.json#/$defs/key' }, value) as boolean;
    for (const good of ['t1/media/42/poster.g3.jpg', 't1/media/42/poster.jpg', 't1/media/42/poster.g12', 't1/.thumbs/a.jpg', 't1/dt=2026-11-20/a.parquet']) {
      expect(key(good), good).toBe(true);
    }
    for (const bad of ['t1/../x', 't1//x', '/t1/x', 't1/x.g0.jpg', 't1/x.g01.jpg', 't1/x y', 't1/..', 't1/./x']) expect(key(bad), bad).toBe(false);
  });

  it('events/envelope: every field is required', () => {
    const example = read(join(CONTRACTS, 'events/envelope.schema.json')).examples[0];
    for (const field of Object.keys(example)) {
      const rest = { ...example };
      delete rest[field];
      expect(validate('events/envelope.schema.json', rest), field).toBe(false);
    }
    expect(validate('events/envelope.schema.json', { ...example, name: 'UserCreated' })).toBe(false);
  });
});
