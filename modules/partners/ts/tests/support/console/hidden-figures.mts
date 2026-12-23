// The answers of the partner routes as a viewer gets them who may not see some figures: the server
// leaves the fields out.

/** The fields that a viewer without `payments.read` does not get. */
export const PAYMENT_KEYS = ['payingUsers', 'payments', 'revenueMinor', 'paidFirst', 'paying', 'paidMinor', 'cacMinor'];

/** The fields that a viewer without `settlements.read` does not get. */
export const EARNING_KEYS = ['earnedMinor', 'returnMinor', 'ltvMinor', 'ltvByAge', 'profitMinor', 'roiBp', 'roasBp', 'paybackDay'];

/** A copy of `value` without the fields of these names, at any depth. */
export const withoutKeys = <T,>(value: T, keys: readonly string[]): T => JSON.parse(JSON.stringify(value), (key, v: unknown) => (keys.includes(key) ? undefined : v)) as T;
