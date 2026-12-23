/** @jsxImportSource react */
// The shared reads, types and words of the Integrations pages: the integrations of the partner,
// the type names, the outcome of a delivery, and the refusals of a write in words.
import { type Poll, useConsole, usePoll } from '@launchwrighthq/console/react';
import type { z } from '@launchwrighthq/kernel';
import { StatusBadge } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { attemptSchema, deliverySchema } from '../../http/deliveries.mts';
import type { integrationListSchema, integrationSchema, postbackSchema } from '../../http/integrations.mts';
import { usePartnerScope } from './scope.tsx';

export type IntegrationRow = z.infer<typeof integrationSchema>;
export type PostbackRow = z.infer<typeof postbackSchema>;
export type IntegrationType = IntegrationRow['type'];
export type DeliveryRow = z.infer<typeof deliverySchema>;
export type AttemptRow = z.infer<typeof attemptSchema>;

/** The answer of `GET /integrations`: the rows, and what the wizard offers. */
export type IntegrationList = z.infer<typeof integrationListSchema>;

/** The types in the order of the type step. */
export const INTEGRATION_TYPES: readonly IntegrationType[] = ['postbacks', 'meta', 'tiktok', 'google', 'test'];

export const TYPE_LABELS: Record<IntegrationType, string> = {
  postbacks: 'S2S postbacks',
  meta: 'Meta Pixel + Conversions API',
  tiktok: 'TikTok Pixel + Events API',
  google: 'Google Ads + GA4',
  test: 'Test',
};

export const TYPE_HINTS: Record<IntegrationType, string> = {
  postbacks: 'Signed requests to your tracker, up to 10 addresses.',
  meta: 'Server events to the Conversions API of one pixel.',
  tiktok: 'Server events to the Events API of one pixel.',
  google: 'Conversions to Google Ads and events to GA4.',
  test: 'Records each delivery and sends nothing.',
};

export const INTEGRATION_REFUSALS: Record<string, string> = {
  'partners.integration.cap': 'The partner has the most integrations it may have.',
  'partners.integration.name': 'An integration name has 1 to 40 characters.',
  'partners.integration.credential': 'Give the access token of this type.',
  'partners.integration.no_test_code': 'Set the test event code of the vendor before a test send.',
  'partners.integration.test_limit': 'This integration sent 10 test events in the last hour. Try again later.',
  'partners.integration.payment_kinds': 'Sending payment events needs the permission payments.read.',
  'partners.integration.goal_in_use': 'A postback sends this goal. Change the postback first.',
  'partners.integration.account_taken': 'Another partner sends to this Google Ads customer.',
  'partners.postback.cap': 'An integration has the most postbacks it may have.',
  'partners.postback.payment_kinds': 'All events include payments, which need the permission payments.read. Choose events without payments.',
  'partners.postback.no_user': 'A postback sends the click id or the user id.',
  'partners.postback.port': 'The address names a port. Use the standard port of https.',
  'partners.postback.host': 'The address names a host that the server does not call.',
  'partners.delivery.not_resendable': 'This delivery cannot be sent again.',
};

/** The vendor id of a pixel row in the grid, such as `Pixel id 1184620937451206`. */
export function vendorLine(i: IntegrationRow): string | null {
  const s = i.settings;
  if (i.type === 'meta' && typeof s.pixelId === 'string') return `Pixel id ${s.pixelId}`;
  if (i.type === 'tiktok' && typeof s.pixelCode === 'string') return `Pixel code ${s.pixelCode}`;
  if (i.type === 'google' && typeof s.customerId === 'string') return `Customer id ${s.customerId}`;
  return null;
}

/** True when a pixel row has a test code: each event goes to the test screen of the vendor. */
export const inTestMode = (i: IntegrationRow): boolean => typeof i.settings.testCode === 'string' && i.settings.testCode !== '';

const OUTCOME_TONE: Record<string, 'success' | 'warning' | 'error' | 'neutral'> = { delivered: 'success', retrying: 'warning', failed: 'error', closed: 'neutral' };
const OUTCOME_LABEL: Record<string, string> = { delivered: 'Delivered', retrying: 'Retrying', failed: 'Failed', closed: 'Closed' };

/** The outcome of a delivery in words: delivered, retrying, failed after the last attempt, or closed before a send. */
export const outcomeLabel = (outcome: string): string => OUTCOME_LABEL[outcome] ?? outcome;

/** The outcome of a delivery as a status badge. */
export function OutcomeBadge({ outcome }: { outcome: string }): ReactNode {
  return <StatusBadge tone={OUTCOME_TONE[outcome] ?? 'neutral'}>{outcomeLabel(outcome)}</StatusBadge>;
}

/** The state of one delivery of a fact: the integration and the outcome, in the colour of the outcome. */
export function DeliveryChip({ d }: { d: Pick<DeliveryRow, 'integrationName' | 'outcome'> }): ReactNode {
  return <StatusBadge tone={OUTCOME_TONE[d.outcome] ?? 'neutral'}>{`${d.integrationName}: ${outcomeLabel(d.outcome).toLowerCase()}`}</StatusBadge>;
}

/** The integrations of the partner. Skipped for a viewer without `integrations.read`. */
export function useIntegrations(): Poll<IntegrationList> {
  const { client } = useConsole();
  const scope = usePartnerScope();
  return usePoll((signal) => client.get<IntegrationList>(scope.path('/integrations'), undefined, signal), null, {
    key: scope.path(''),
    skip: !scope.canRead('integrations.read'),
  });
}

/** The fact kinds of the app and the live goals of the partner with their labels, from `GET /integrations`. */
export function useIntegrationKinds(): Map<string, string> {
  const list = useIntegrations();
  return new Map((list.data?.kinds ?? []).map((k) => [k.name, k.label]));
}
