// The test send of an integration: one event of a kind with sample values, sent now and kept in the
// Deliveries log as a test row that is never open and never sent again. A pixel test carries the
// test code of the vendor, or its validation mode, so it never reaches the reports of the
// partner. Ten test sends an hour per integration, counted in the database.
import { randomUUID } from 'node:crypto';
import type { Db } from '@launchwrighthq/db';
import { and, count, eq, gte } from 'drizzle-orm';
import type { PixelOutcome } from '../drivers/pixel/contract.mts';
import { sha256 } from '../drivers/pixel/contract.mts';
import { deliveries, type IntegrationRow, type PartnerRow, type PostbackRow } from '../schema.mts';
import { requestRecord } from './deliveries-send.mts';
import { insertAttempt } from './deliveries-write.mts';
import { rowFor } from './event-map.mts';
import { refuseIntegration } from './integrations-rules.mts';
import type { PostbackTransport, SendOutcome } from './integrations-tokens.mts';
import { isPixelType, type PixelType, type PixelTypeDef, sendPixel, storedRows } from './pixels.mts';
import { buildRequest, sampleValues } from './postbacks-request.mts';

/** The most test sends of one integration in one hour. */
export const TEST_SENDS_PER_HOUR = 10;

export interface TestDeps {
  transport: () => PostbackTransport;
  pixels: () => Record<PixelType, PixelTypeDef>;
  credentialOf(row: IntegrationRow): string | null;
}

export interface TestResult {
  deliveryId: string;
  outcome: 'delivered' | 'failed';
  status: number | null;
  error: string | null;
}

async function sendTestPixel(deps: TestDeps, partner: PartnerRow, integration: IntegrationRow, kind: string, at: Date): Promise<{ outcome: PixelOutcome; request: Record<string, unknown> | null }> {
  const settings = Object.fromEntries(Object.entries(integration.settings).filter(([k]) => k !== 'events'));
  if ((integration.type === 'meta' || integration.type === 'tiktok') && typeof settings.testCode !== 'string') {
    refuseIntegration(400, 'no_test_code', 'Set the test event code of the vendor before a test send.');
  }
  const row = rowFor(storedRows(integration.settings), kind);
  if (row === null) refuseIntegration(400, 'kind', `The integration does not send ${kind}.`, { kind });
  const identity = { externalId: sha256(`test-${partner.id}`), clickIds: { gclid: 'TeSt-gclid-001', ga_client_id: `${at.getTime() % 2_000_000_000}.${Math.floor(at.getTime() / 1000)}` } };
  const event = { key: kind, eventId: `test-${randomUUID()}`, at, identity, test: true };
  const outcome = await sendPixel(deps.pixels()[integration.type as PixelType], { settings, credential: deps.credentialOf(integration), event }, row as NonNullable<typeof row>);
  return { outcome, request: outcome.request ?? null };
}

async function sendTestPostback(deps: TestDeps, partner: PartnerRow, integration: IntegrationRow, postback: PostbackRow, kind: string, deliveryId: string, at: Date): Promise<{ outcome: SendOutcome; request: Record<string, unknown> }> {
  const secret = deps.credentialOf(integration);
  if (secret === null) return refuseIntegration(400, 'credential', 'The integration has no signing secret. Rotate it.');
  const request = buildRequest({ method: postback.method === 'GET' ? 'GET' : 'POST', url: postback.url, params: postback.params }, kind, sampleValues(kind, partner.slug, at), { sub1: 'test' });
  const outcome = await deps.transport().send({ ...request, secret, event: kind, deliveryId });
  return { outcome, request: requestRecord(request) };
}

/** Sends one test event and records it. A `test` integration records it as delivered and sends nothing. */
export async function testSend(db: Db, deps: TestDeps, partner: PartnerRow, integration: IntegrationRow, postback: PostbackRow | null, kind: string, at: Date): Promise<TestResult> {
  const [sent] = await db
    .select({ n: count() })
    .from(deliveries)
    .where(and(eq(deliveries.integrationId, integration.id), eq(deliveries.test, true), gte(deliveries.createdAt, new Date(at.getTime() - 3_600_000))));
  if ((sent?.n ?? 0) >= TEST_SENDS_PER_HOUR) refuseIntegration(429, 'test_limit', `An integration has ${TEST_SENDS_PER_HOUR} test sends an hour.`, { max: TEST_SENDS_PER_HOUR });
  const deliveryId = randomUUID();
  const { outcome, request } =
    integration.type === 'test'
      ? { outcome: { kind: 'delivered', status: 200, durationMs: 0 } as SendOutcome, request: { event: kind } }
      : isPixelType(integration.type)
        ? await sendTestPixel(deps, partner, integration, kind, at)
        : await sendTestPostback(deps, partner, integration, postback ?? refuseIntegration(400, 'postback', 'A test of a postbacks integration names its postback.'), kind, deliveryId, at);
  const delivered = outcome.kind === 'delivered';
  const error = outcome.kind === 'delivered' ? null : (outcome.error ?? null);
  await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(deliveries)
      .values({
        id: deliveryId,
        tenantId: partner.tenantId,
        partnerId: partner.id,
        factId: randomUUID(),
        integrationId: integration.id,
        postbackId: postback?.id ?? null,
        event: kind,
        attempts: 1,
        lastStatus: outcome.status,
        lastError: error,
        nextAttemptAt: at,
        deliveredAt: delivered ? at : null,
        deadAt: delivered ? null : at,
        test: true,
      })
      .returning();
    if (row !== undefined) await insertAttempt(tx, { ...row, attempts: 0 }, delivered ? 'delivered' : 'permanent', outcome, request, at);
  });
  return { deliveryId, outcome: delivered ? 'delivered' : 'failed', status: outcome.status, error };
}
