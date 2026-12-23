// The endpoint part of `WebhookService`: create, change, list and rotate the endpoints of a tenant.
import { type Db, uuidv7, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type EventDef, LaunchwrightError, type z } from '@launchwrighthq/kernel';
import type { Actor } from '@launchwrighthq/rbac';
import { desc, eq } from 'drizzle-orm';
import { type EndpointChangedPayload, endpointCreated, endpointDeleted, endpointUpdated, secretRotated } from '../events.mts';
import { endpoints, type EndpointRow } from '../schema.mts';
import { generateSecret } from './signature.mts';
import { checkEndpointUrl } from './url.mts';
import { endpointInput, notFound, ownerIs, publicEndpoint, rotateInput, secretAad, UUID, type WebhookStore } from './webhook-store.mts';
import type { Endpoint, EndpointInput, EndpointOwner, EndpointPatch, PageInput, Paged, RotateOptions } from './webhooks.mts';

/** The endpoints of the tenants. Each call needs `webhooks.read` or `webhooks.write` in `actor.tenantId`. */
export class WebhookEndpoints {
  constructor(private readonly store: WebhookStore) {}

  /** The same endpoint calls on the caller's transaction. */
  private inTx(tx: Db): WebhookEndpoints {
    return new WebhookEndpoints(withTx(this.store, tx, 'deps.db'));
  }

  /** Adds an endpoint. Returns it with its signing secret: `input.secret`, or a new one. The table keeps it sealed. */
  async createEndpoint(actor: Actor, input: EndpointInput, opts: WriteOptions = {}): Promise<{ endpoint: Endpoint; secret: string }> {
    if (opts.tx) return this.inTx(opts.tx).createEndpoint(actor, input);
    await this.store.authorize(actor, 'webhooks.write');
    const parsed = this.parseInput(input);
    const url = await this.checkUrl(parsed.url);
    const id = uuidv7();
    const secret = parsed.secret ?? generateSecret(this.store.cfg.secretPrefix);
    const row = await this.store.deps.db.transaction(async (tx) => {
      const [inserted] = await this.store.endpointsOf(tx, actor.tenantId).insert({
        id,
        url: url.href,
        events: [...new Set(parsed.events)],
        description: parsed.description ?? null,
        active: parsed.active ?? true,
        secret: this.store.deps.box.seal(secret, secretAad(id)),
        createdBy: actor.userId,
        ownerKind: parsed.owner?.kind ?? null,
        ownerId: parsed.owner?.id ?? null,
      });
      if (!inserted) throw new LaunchwrightError('webhooks.endpoint.insert', 'The insert of a webhook endpoint returned no row.');
      return this.changed(endpointCreated, inserted, tx);
    });
    return { endpoint: publicEndpoint(row), secret };
  }

  /** Changes the URL, the event filter, the description or `active`, and with `active: false` the `disabledReason`. A new URL passes the URL check again. */
  async updateEndpoint(actor: Actor, id: string, patch: EndpointPatch, opts: WriteOptions = {}): Promise<Endpoint> {
    if (opts.tx) return this.inTx(opts.tx).updateEndpoint(actor, id, patch);
    await this.store.authorize(actor, 'webhooks.write');
    const current = await this.store.requireEndpoint(actor.tenantId, id);
    const parsed = this.parseInput({ url: current.url, events: current.events, ...patch });
    const changes: Partial<EndpointRow> = {};
    if (patch.url !== undefined) changes.url = (await this.checkUrl(parsed.url)).href;
    if (patch.events !== undefined) changes.events = [...new Set(parsed.events)];
    if (patch.description !== undefined) changes.description = parsed.description ?? null;
    if (patch.active !== undefined) changes.active = parsed.active ?? true;
    // Turning an endpoint on again clears the mark of the service.
    if (changes.active === true) Object.assign(changes, { disabledAt: null, disabledReason: null });
    if (parsed.disabledReason !== undefined) Object.assign(changes, this.disabledMark(patch, parsed.disabledReason));
    if (Object.keys(changes).length === 0) return publicEndpoint(current);
    const row = await this.store.deps.db.transaction(async (tx) => {
      const [updated] = await this.store.endpointsOf(tx, actor.tenantId).update(changes, eq(endpoints.id, id));
      if (!updated) throw notFound('endpoint', id, actor.tenantId);
      return this.changed(endpointUpdated, updated, tx);
    });
    return publicEndpoint(row);
  }

  /** The mark of a `disabledReason` patch. Null sets only the time. Throws `webhooks.endpoint.invalid` without `active: false`. */
  private disabledMark(patch: EndpointPatch, reason: string | null): Partial<EndpointRow> {
    if (patch.active !== false) {
      throw new LaunchwrightError('webhooks.endpoint.invalid', 'The webhook endpoint input is invalid: disabledReason: give it with active: false.', {
        context: { issues: ['disabledReason'] },
      });
    }
    return { disabledAt: new Date(this.store.deps.io.now()), disabledReason: reason };
  }

  /** Removes an endpoint and its delivery log. A scheduled attempt then finds no delivery and stops. */
  async deleteEndpoint(actor: Actor, id: string, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return this.inTx(opts.tx).deleteEndpoint(actor, id);
    await this.store.authorize(actor, 'webhooks.write');
    if (!UUID.test(id)) throw notFound('endpoint', id, actor.tenantId);
    await this.store.deps.db.transaction(async (tx) => {
      const [row] = await this.store.endpointsOf(tx, actor.tenantId).delete(eq(endpoints.id, id));
      if (row === undefined) throw notFound('endpoint', id, actor.tenantId);
      await this.changed(endpointDeleted, row, tx);
    });
  }

  /** Replaces the signing secret with `opts.secret`, or a new one, and returns it. The old secret stops working at once. */
  async rotateSecret(actor: Actor, id: string, opts: RotateOptions = {}): Promise<string> {
    if (opts.tx) return this.inTx(opts.tx).rotateSecret(actor, id, { secret: opts.secret });
    await this.store.authorize(actor, 'webhooks.write');
    const given = this.parsed(rotateInput.safeParse({ secret: opts.secret })).secret;
    await this.store.requireEndpoint(actor.tenantId, id);
    const secret = given ?? generateSecret(this.store.cfg.secretPrefix);
    await this.store.deps.db.transaction(async (tx) => {
      const [row] = await this.store.endpointsOf(tx, actor.tenantId).update({ secret: this.store.deps.box.seal(secret, secretAad(id)) }, eq(endpoints.id, id));
      if (row !== undefined) await this.changed(secretRotated, row, tx);
    });
    return secret;
  }

  /** Emits `event` for an endpoint whose change commits in `tx`, and gives the row back. */
  private async changed(event: EventDef<EndpointChangedPayload>, row: EndpointRow, tx: Db): Promise<EndpointRow> {
    await this.store.deps.events?.emit(event, { endpointId: row.id, tenantId: row.tenantId, url: row.url, events: row.events, active: row.active }, { tx });
    return row;
  }

  /** The endpoints of the tenant, newest first. `opts.owner` narrows to the endpoints of one owner. */
  async listEndpoints(actor: Actor, opts: { owner?: EndpointOwner } = {}): Promise<Endpoint[]> {
    await this.store.authorize(actor, 'webhooks.read');
    const rows = await this.store.deps.db
      .select()
      .from(endpoints)
      .where(this.store.endpointsOf(this.store.deps.db, actor.tenantId).where(...(opts.owner === undefined ? [] : [ownerIs(opts.owner)])))
      .orderBy(desc(endpoints.createdAt), desc(endpoints.id));
    return rows.map(publicEndpoint);
  }

  async getEndpoint(actor: Actor, id: string): Promise<Endpoint | undefined> {
    await this.store.authorize(actor, 'webhooks.read');
    const row = await this.store.findEndpoint(actor.tenantId, id);
    return row ? publicEndpoint(row) : undefined;
  }

  /**
   * One page of the endpoints of the tenant, newest first, and the count of every endpoint.
   * `limit` is 1 to 200 (default 50); `offset` is 0 or more.
   */
  async pageEndpoints(actor: Actor, page: PageInput = {}): Promise<Paged<Endpoint>> {
    await this.store.authorize(actor, 'webhooks.read');
    const { limit, offset } = this.store.checkPage(page, this.store.cfg.defaultLimit);
    const scoped = this.store.endpointsOf(this.store.deps.db, actor.tenantId);
    const [rows, total] = await Promise.all([
      this.store.deps.db.select().from(endpoints).where(scoped.where()).orderBy(desc(endpoints.createdAt), desc(endpoints.id)).limit(limit).offset(offset),
      scoped.count(),
    ]);
    return { rows: rows.map(publicEndpoint), total };
  }

  parseInput(input: EndpointPatch): z.infer<typeof endpointInput> {
    return this.parsed(endpointInput.safeParse(input));
  }

  /** The parsed input, or `webhooks.endpoint.invalid` with the names of the bad fields. */
  private parsed<T>(parsed: z.ZodSafeParseResult<T>): T {
    if (!parsed.success) {
      throw new LaunchwrightError('webhooks.endpoint.invalid', `The webhook endpoint input is invalid: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`, {
        cause: parsed.error,
        context: { issues: parsed.error.issues.map((i) => i.path.join('.')) },
      });
    }
    return parsed.data;
  }

  checkUrl(raw: string): Promise<URL> {
    return checkEndpointUrl(raw, { allowHttp: this.store.cfg.allowHttp, lookup: this.store.deps.io.lookup });
  }
}
