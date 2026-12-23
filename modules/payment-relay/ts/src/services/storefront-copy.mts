import { z } from '@launchwrighthq/kernel';

export const english = {
  day: 'every day', days: 'every {count} days', week: 'every week', weeks: 'every {count} weeks',
  month: 'every month', months: 'every {count} months', year: 'every year', years: 'every {count} years',
  backStore: 'Return to store',
  invitation: 'Open your app', invitationHint: 'Choose a plan in your app to open a secure checkout.',
  loading: 'Loading offer', unavailable: 'Offer unavailable', retry: 'Try again', invalid: 'Link unavailable',
  invalidHint: 'Open the store again to check your latest order.', unavailableHint: 'We could not load this offer. Try again in a moment.',
  review: 'Review your plan', reviewPlan: 'Review plan', price: 'Plan price', once: 'One-time payment',
  renewal: 'Your plan renews {period}. Cancel before the next charge.', submit: 'Continue to payment',
  opens: 'Checkout opens in a new tab.', pending: 'Checking payment', pendingHint: 'Finish checkout in the other tab.',
  reopen: 'Reopen checkout', waiting: 'Still waiting', waitingHint: 'Check the original payment before trying again.',
  check: 'Check payment status', paid: 'Payment confirmed', paidHint: 'You can close this tab.', back: 'Return to app',
  failed: 'Payment failed', failedHint: 'Review your plan before trying again.',
};

const name = z.enum(Object.keys(english) as Array<keyof typeof english>);
const locale = z.string().regex(/^[A-Za-z]{2,8}(?:-[a-zA-Z0-9]{1,8})*$/);
export const storefrontCopySchema = z.record(locale, z.partialRecord(name, z.string().trim().min(1).max(500)));
