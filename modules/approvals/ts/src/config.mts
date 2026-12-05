import { z } from '@launchwrighthq/kernel';

const DEFAULT_LIMIT = 50;
const SUMMARY_MAX = 300;

/**
 * Config section `approvals`.
 * - `maxLimit`: the largest page that `list` gives.
 * - `allowSelfReview`: when true, the requester can approve or reject their own request.
 * - `defaultLimit`: the page that `list` gives when the caller names no limit.
 * - `summaryMax`: the most characters of a stored error summary.
 */
export const approvalsConfig = z.strictObject({
  maxLimit: z.number().int().min(1).default(200),
  allowSelfReview: z.boolean().default(false),
  defaultLimit: z.number().int().min(1).default(DEFAULT_LIMIT),
  summaryMax: z.number().int().min(10).default(SUMMARY_MAX),
});
export type ApprovalsConfig = z.infer<typeof approvalsConfig>;
