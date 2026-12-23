import { defineStory, json, type Story } from '@launchwrighthq/ui/stories';
import type { ReactNode } from 'react';
import { JsonReview, type ReviewProps } from '../review.tsx';
import { PageStage } from './page-samples.mts';

const REQUEST: ReviewProps['request'] = {
  id: 'request-12',
  kind: 'invoices.refund',
  payload: { invoice: 'INV-2042', amount: 120, currency: 'EUR', reason: 'Paid twice' },
  state: 'pending',
  requestedBy: 'robin@example.com',
  createdAt: '2026-12-14T09:30:00.000Z',
};

function JsonReviewStory(props: ReviewProps): ReactNode {
  return (
    <PageStage>
      <JsonReview {...props} />
    </PageStage>
  );
}

export const jsonReviewStories: Story[] = [
  defineStory<unknown>({
    id: 'json-review',
    group: 'Content',
    component: JsonReview,
    render: JsonReviewStory,
    from: '@launchwrighthq/console/react',
    layout: 'fill',
    about: 'The payload of an approval request as JSON. The approvals page shows it for a request kind that has no review component of its own.',
    controls: { request: json(REQUEST, { type: "ReviewProps['request']", about: 'The request. Only its payload shows.' }) },
    presets: {
      'nested payload': { request: { ...REQUEST, payload: { audience: { country: ['DE', 'FR'], active: true }, message: { title: 'Your report is ready', buttons: ['Open'] } } } },
      'long value': { request: { ...REQUEST, payload: { note: 'The customer paid the invoice by card and again by bank transfer on the same day, and asked for the second payment back.' } } },
      'empty payload': { request: { ...REQUEST, payload: {} } },
    },
  }),
];
