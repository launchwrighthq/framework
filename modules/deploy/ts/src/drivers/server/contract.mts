import type { Driver } from '@launchwrighthq/kernel';

/** The version of the server provider interface. A breaking change bumps it. */
export const SERVER_SPEC_VERSION = '1';

/**
 * Capabilities of a server provider.
 * - `destroy`: destroy(id) ends a server now. Hourly providers have it.
 * - `cancel`: cancel(id) ends a monthly contract at the end of its paid term. Contabo has it and
 *   has no `destroy`.
 * - `labels`: the provider stores labels on a server, so list() filters by them on the server side.
 */
export const SERVER_CAPABILITIES = ['destroy', 'cancel', 'labels'] as const;
export type ServerCapability = (typeof SERVER_CAPABILITIES)[number];

/** How a provider bills a server. */
export type Billing = 'hourly' | 'monthly';

/**
 * What create() asks for. `type` and `location` use the provider's own names (Hetzner `cpx31` in
 * `fsn1`, DigitalOcean `s-4vcpu-8gb` in `fra1`, Contabo product `V45` in `EU`, AWS `t3.large` in a
 * subnet). `image` is the provider's image name or id. `sshKeys` are the provider's key ids or names.
 */
export interface ServerSpec {
  name: string;
  type: string;
  location: string;
  image: string;
  userData?: string;
  sshKeys?: string[];
  labels?: Record<string, string>;
}

/** The normalised state of a server. `cancelled` is a Contabo server past or at its cancel date. */
export type ServerState = 'starting' | 'running' | 'stopped' | 'deleting' | 'cancelled' | 'unknown';

export interface Server {
  /** The provider's own id, as a string. */
  id: string;
  name: string;
  provider: string;
  type: string;
  location: string | null;
  state: ServerState;
  ipv4: string | null;
  labels: Record<string, string>;
  /** ISO time, or null when the provider does not say. */
  createdAt: string | null;
  billing: Billing;
  /** Contabo only: the day the contract ends, or null. */
  cancelDate?: string | null;
}

/**
 * Rents and lists servers at one provider. Errors are LaunchwrightError:
 * `deploy.server.auth` (401 or 403), `deploy.server.not-found` (404 for one id),
 * `deploy.server.unavailable` (no answer, 429 or 5xx), `deploy.server.refused` (the provider
 * refused the request, for example no capacity for a type), `deploy.server.http` (another status),
 * `deploy.server.read` (a body the driver cannot read), and `deploy.server.destroy-unsupported`.
 * No message holds a credential.
 */
export interface ServerProvider extends Driver {
  /** Bills by the hour or by the month. The autoscaler releases hourly servers only. */
  readonly billing: Billing;
  create(spec: ServerSpec): Promise<Server>;
  /** The servers that carry every label in `labels`. Without labels, every server of the account. */
  list(labels?: Record<string, string>): Promise<Server[]>;
  status(id: string): Promise<Server>;
  /** Ends the server now. Without the `destroy` capability it throws `deploy.server.destroy-unsupported`. */
  destroy(id: string): Promise<void>;
  /** Present with the `cancel` capability: ends the contract at the end of the paid term. */
  cancel?(id: string): Promise<{ cancelDate: string | null }>;
}

/** True when a server carries every label in `labels`. */
export function hasLabels(server: Server, labels: Record<string, string> | undefined): boolean {
  return Object.entries(labels ?? {}).every(([k, v]) => server.labels[k] === v);
}
