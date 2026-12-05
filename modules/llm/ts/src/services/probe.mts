// `lw llm probe`: list the models of each profile, check that each endpoint enforces a JSON
// schema, and report the chains that name a profile that is not configured.
import { messageOf } from '@launchwrighthq/kernel';
import type { LlmConfig } from '../config.mts';
import { LlmError } from './errors.mts';
import type { LlmManager } from './manager.mts';
import { parseJsonAnswer } from './policies.mts';
import { checkRouting, type RoutingProblem } from './routing.mts';

export interface ProbeProfile {
  profile: string;
  driver: string;
  /** The model ids of the endpoint, when the driver can list them. */
  models?: string[];
  /** True when the default model is in `models`; null when there is no list or no default model. */
  defaultModelListed: boolean | null;
  /** `enforced`: the answer matched the schema. `not-enforced`: it did not. `error`: the call failed. */
  schema: 'enforced' | 'not-enforced' | 'error' | 'skipped';
  /** The error or the reason, for `error`, `not-enforced` and a failed model list. */
  detail?: string;
}

export interface ProbeReport {
  profiles: ProbeProfile[];
  /** Chains that do not parse, name an unknown flag, or name a profile that is not configured. */
  routing: RoutingProblem[];
}

export interface ProbeOptions {
  /** Only these profiles. Default: all. */
  profiles?: string[];
  /** Skip the schema call, which costs one request per profile. */
  schema?: boolean;
  signal?: AbortSignal;
}

const PROBE_SCHEMA = {
  name: 'probe',
  schema: {
    type: 'object',
    properties: { ok: { type: 'boolean' }, city: { type: 'string' } },
    required: ['ok', 'city'],
    additionalProperties: false,
  },
};

const message = (err: unknown): string => (err instanceof LlmError ? `${err.code}: ${err.message}` : messageOf(err));

/** Probes every configured profile. A failure of one profile is in its row; the probe goes on. */
export async function probe(manager: LlmManager, config: Pick<LlmConfig, 'tasks' | 'overrides' | 'fallback'>, opts: ProbeOptions = {}): Promise<ProbeReport> {
  const routing = checkRouting({ tasks: config.tasks, overrides: config.overrides, ...(config.fallback ? { fallback: config.fallback } : {}) }, [...manager.profiles.keys()]);
  const out: ProbeProfile[] = [];
  for (const [name, p] of manager.profiles) {
    if (opts.profiles && !opts.profiles.includes(name)) continue;
    const row: ProbeProfile = { profile: name, driver: p.driver, defaultModelListed: null, schema: 'skipped' };
    out.push(row);
    let driver;
    let apiKey: string | undefined;
    try {
      driver = manager.chatDriver(name);
      apiKey = await manager.apiKeyOf(p);
    } catch (err) {
      row.schema = 'error';
      row.detail = message(err);
      continue;
    }
    if (!driver) {
      row.detail = `driver ${p.driver} has no chat support`;
      continue;
    }
    if (driver.supports('models') && driver.listModels) {
      try {
        row.models = await driver.listModels({ ...(apiKey ? { apiKey } : {}), ...(opts.signal ? { signal: opts.signal } : {}) });
        if (p.defaultModel) row.defaultModelListed = row.models.includes(p.defaultModel);
      } catch (err) {
        row.detail = `model list failed: ${message(err)}`;
      }
    }
    if (opts.schema === false || !p.defaultModel) {
      if (!p.defaultModel && opts.schema !== false) row.detail = 'no defaultModel, so no schema probe';
      continue;
    }
    try {
      const r = await driver.chat({
        model: p.defaultModel,
        ...(apiKey ? { apiKey } : {}),
        ...(opts.signal ? { signal: opts.signal } : {}),
        messages: [{ role: 'user', content: '[case:probe] Reply with ok set to true and the capital of France as city.' }],
        maxTokens: 256,
        schema: PROBE_SCHEMA,
        schemaMode: p.bindsSchema ? 'bind' : 'prompt',
      });
      const json = parseJsonAnswer(r.text, { driver: p.driver, profile: name, model: p.defaultModel }) as Record<string, unknown> | null;
      const ok = json !== null && typeof json === 'object' && json['ok'] === true && typeof json['city'] === 'string' && Object.keys(json).length === 2;
      row.schema = ok ? 'enforced' : 'not-enforced';
      if (!ok) row.detail = `the answer does not match the schema: ${r.text.slice(0, 120)}`;
    } catch (err) {
      if (err instanceof LlmError && err.kind === 'malformed') {
        row.schema = 'not-enforced';
        row.detail = err.message;
      } else {
        row.schema = 'error';
        row.detail = message(err);
      }
    }
  }
  return { profiles: out, routing };
}
