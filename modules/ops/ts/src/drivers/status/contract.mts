import type { Driver } from '@launchwrighthq/kernel';
import type { Money } from '../../services/money.mts';

/** The version of the status probe interface. A breaking change bumps it. */
export const STATUS_SPEC_VERSION = '1';

/**
 * Capabilities of a status probe: what a reading can carry.
 * - `auth`: the probe proves that the credential works. Every probe has it.
 * - `balance`: the reading carries `balance`, the money left on a prepaid account.
 * - `quota`: the reading carries `quota`, the part of an allowance or budget in use.
 */
export const STATUS_CAPABILITIES = ['auth', 'balance', 'quota'] as const;
export type StatusCapability = (typeof STATUS_CAPABILITIES)[number];

/** The part of an allowance in use. `unit` is the supplier's own unit, for example `GB` or `USD`. */
export interface Quota {
  used: number;
  limit: number;
  unit: string;
}

/**
 * What a probe read from one supplier account.
 * `ok` is false when the supplier answered and the account needs a person: a balance below its
 * floor, a locked account, a disabled domain, an allowance at its ceiling.
 * `detail` is one line for an operator. It never holds a credential or a raw body.
 */
export interface StatusReading {
  ok: boolean;
  balance?: Money;
  quota?: Quota;
  detail?: string;
}

/**
 * A provider balance and health probe, one driver per supplier.
 *
 * probe() rejects with LaunchwrightError when it cannot read the account:
 * `ops.status.auth` (credential rejected), `ops.status.billing` (402), `ops.status.unavailable`
 * (no answer, 429 or 5xx), `ops.status.http` (another status) or `ops.status.read` (a body it
 * cannot read). No message holds the credential.
 */
export interface StatusProbe extends Driver {
  probe(): Promise<StatusReading>;
}
