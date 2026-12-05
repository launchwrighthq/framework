// A registry with a key family and custom scopes, and the scope settings that go with it.
import { z } from '@launchwrighthq/kernel';
import { defineConfigRegistry } from '../../src/index.mts';

/** The custom scopes of the `config` section. */
export const CUSTOM_SCOPES = ['account', 'group'];

/** A read order with no tenant, and the machine row after the custom scopes. */
export const PRECEDENCE = ['account', 'group', 'machine', 'global'];

export const SHARE_FAMILY = 'proxy.share.{provider}';

export const scopedRegistry = defineConfigRegistry(
  z.object({
    proxy: z.object({
      share: z.object({
        '{provider}': z.number().min(0).max(1).describe('The traffic share of one proxy provider').meta({ scopes: ['account'] }),
      }),
      timeout_ms: z
        .number()
        .int()
        .min(1)
        .describe('The proxy timeout')
        .meta({ scopes: ['group', 'account', 'tenant'] }),
      region: z.string().describe('The proxy region'),
    }),
  }),
  { proxy: { share: { '{provider}': 0.5 }, timeout_ms: 1000, region: 'eu' } },
);
