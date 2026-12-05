// The probe config keys of a driver that probes through its proxy (webshare, dataimpulse, iproyal).
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { flag, numeric } from './numeric.mts';
import { DEFAULT_PROBE_TIMEOUT_MS, DEFAULT_PROBE_URL, type FaultTokens } from './probe.mts';

const tokenList = z.array(z.string().min(1)).min(1);

/** Config keys that every probing driver has. */
export const probeKeys = {
  /** One probe target. Default `DEFAULT_PROBE_URL`. Not together with `probeUrls`. */
  probeUrl: z.url().optional(),
  /** 1 to 3 probe targets, asked in order through the same proxy. Every answer must give one exit. */
  probeUrls: z.array(z.url()).min(1).max(3).optional(),
  probeTimeoutMs: numeric(z.number().int().min(1).default(DEFAULT_PROBE_TIMEOUT_MS)),
  /** True: an IPv6 exit is a SESSION fault. */
  probeIpv4: flag(z.boolean().default(false)),
  /** Provider error tokens by scope. Left out: the tokens of the driver. */
  faultTokens: z.object({ PROVIDER: tokenList.optional(), SESSION: tokenList.optional(), TRANSIENT: tokenList.optional() }).strict().optional(),
};

/** The parsed probe keys. */
export interface ProbeConfig {
  probeUrl?: string | undefined;
  probeUrls?: string[] | undefined;
  probeTimeoutMs: number;
  probeIpv4: boolean;
  faultTokens?: FaultTokens | undefined;
}

/** What one probe of a profile does. */
export interface ProbeSettings {
  urls: readonly string[];
  timeoutMs: number;
  ipv4: boolean;
  tokens: FaultTokens;
}

/**
 * The probe settings of a profile. `faultTokens` replaces `defaultTokens`, the tokens of the driver.
 * Throws `proxy.probe.config` with `context.key` `probeUrls` when both `probeUrl` and `probeUrls` are set.
 */
export function probeSettings(cfg: ProbeConfig, defaultTokens: FaultTokens = {}): ProbeSettings {
  if (cfg.probeUrl !== undefined && cfg.probeUrls !== undefined) {
    throw new LaunchwrightError('proxy.probe.config', 'Set probeUrl or probeUrls, not both', { context: { key: 'probeUrls' } });
  }
  return {
    urls: cfg.probeUrls ?? [cfg.probeUrl ?? DEFAULT_PROBE_URL],
    timeoutMs: cfg.probeTimeoutMs,
    ipv4: cfg.probeIpv4,
    tokens: cfg.faultTokens ?? defaultTokens,
  };
}
