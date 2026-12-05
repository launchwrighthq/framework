import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type Billing, hasLabels, SERVER_SPEC_VERSION, type Server, type ServerProvider, type ServerSpec } from './contract.mts';

export const fakeServerConfig = z.strictObject({
  /** `hourly` gives `destroy`. `monthly` gives `cancel` and refuses destroy, as Contabo does. */
  billing: z.enum(['hourly', 'monthly']).default('hourly'),
  /** When true, every call rejects as a refused credential. */
  refuse: z.boolean().default(false),
});

/** A provider that keeps its servers in memory. For tests and for a project without a provider yet. */
export class FakeServerProvider extends BaseDriver implements ServerProvider {
  readonly billing: Billing;
  readonly servers = new Map<string, Server>();
  refuse: boolean;
  /** create() calls, in order. */
  readonly created: ServerSpec[] = [];
  private next = 1;
  private clock = Date.parse('2026-11-11T10:00:00Z');

  constructor(cfg: Record<string, unknown> = {}) {
    const parsed = fakeServerConfig.parse(cfg);
    super('fake', SERVER_SPEC_VERSION, parsed.billing === 'hourly' ? ['destroy', 'labels'] : ['cancel', 'labels']);
    this.billing = parsed.billing;
    this.refuse = parsed.refuse;
  }

  async create(spec: ServerSpec): Promise<Server> {
    this.guard();
    this.created.push(spec);
    const id = String(this.next++);
    this.clock += 60_000;
    const server: Server = {
      id,
      name: spec.name,
      provider: 'fake',
      type: spec.type,
      location: spec.location,
      state: 'running',
      ipv4: `192.0.2.${Number(id) % 250}`,
      labels: { ...spec.labels },
      createdAt: new Date(this.clock).toISOString(),
      billing: this.billing,
      ...(this.billing === 'monthly' ? { cancelDate: null } : {}),
    };
    this.servers.set(id, server);
    return { ...server };
  }

  async list(labels?: Record<string, string>): Promise<Server[]> {
    this.guard();
    return [...this.servers.values()].filter((s) => hasLabels(s, labels)).map((s) => ({ ...s }));
  }

  async status(id: string): Promise<Server> {
    this.guard();
    const s = this.servers.get(id);
    if (!s) throw new LaunchwrightError('deploy.server.not-found', `fake: no server ${id}`, { context: { provider: 'fake', id } });
    return { ...s };
  }

  async destroy(id: string): Promise<void> {
    this.guard();
    if (this.billing === 'monthly') {
      throw new LaunchwrightError('deploy.server.destroy-unsupported', `fake: server ${id} is billed by the month. Use cancel to end its contract.`, {
        context: { provider: 'fake', id, use: 'cancel' },
      });
    }
    if (!this.servers.delete(id)) throw new LaunchwrightError('deploy.server.not-found', `fake: no server ${id}`, { context: { provider: 'fake', id } });
  }

  async cancel(id: string): Promise<{ cancelDate: string | null }> {
    this.guard();
    if (this.billing !== 'monthly') {
      throw new LaunchwrightError('deploy.server.cancel-unsupported', `fake: server ${id} is billed by the hour. Use destroy.`, { context: { provider: 'fake', id } });
    }
    const s = this.servers.get(id);
    if (!s) throw new LaunchwrightError('deploy.server.not-found', `fake: no server ${id}`, { context: { provider: 'fake', id } });
    s.cancelDate = '2026-12-10';
    return { cancelDate: s.cancelDate };
  }

  private guard(): void {
    if (this.refuse) throw new LaunchwrightError('deploy.server.auth', 'fake: the provider rejected the credential (HTTP 401)', { context: { provider: 'fake', status: 401 } });
  }
}
