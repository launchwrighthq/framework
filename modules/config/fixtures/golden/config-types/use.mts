// Uses the generated accessors with their types. ts/tests/guards/config-types.test.mts compiles
// it: each `@ts-expect-error` line must fail, and every other line must pass.
import type { ConfigService } from '../../../ts/src/index.mts';
import { type ConfigValues, type FlagKey, typedConfig } from './config.gen.mts';

export function useTypedConfig(config: ConfigService): unknown[] {
  const cfg = typedConfig(config);
  const mode: 'fast' | 'safe' = cfg.feed.mode();
  const limit: number = cfg.abuse.signup_limit_per_hour({ tenantId: 't1' });
  const banner: string | null = cfg.feed.banner();
  const countries: string[] = cfg.abuse.blocked_countries();
  const range: { min: number; max: number } = cfg.feed.limits();
  const ttl: number = cfg['edge-cache'].ttl_ms();
  const on: boolean = cfg.feed.new_ranking({ userId: 'u1', tenantId: 't1' });
  const beta: boolean = cfg.billing.beta();
  const flag: FlagKey = 'feed.pilot';
  const value: ConfigValues['feed.new_ranking'] = { enabled: true, rollout: { by: 'user', percent: 10 } };
  // @ts-expect-error feed.mode is 'fast' | 'safe', not any string
  const wrongMode: 'other' = cfg.feed.mode();
  // @ts-expect-error abuse.signup_limit_per_hour is a number
  const wrongLimit: string = cfg.abuse.signup_limit_per_hour();
  // @ts-expect-error there is no key feed.nope
  cfg.feed.nope();
  // @ts-expect-error a flag accessor gives a boolean
  const wrongFlag: string = cfg.feed.pilot({ userId: 'u1' });
  // @ts-expect-error feed.mode is not a flag
  const wrongKey: FlagKey = 'feed.mode';
  return [mode, limit, banner, countries, range, ttl, on, beta, flag, value, wrongMode, wrongLimit, wrongFlag, wrongKey];
}
