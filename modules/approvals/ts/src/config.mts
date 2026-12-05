import { z } from '@launchwrighthq/kernel';

/**
 * Config section `approvals`.
 * - `maxLimit`: the largest page that `list` gives.
 * - `allowSelfReview`: when true, the requester can approve or reject their own request.
 */
export const approvalsConfig = z.object({
  maxLimit: z.number().int().min(1).default(200),
  allowSelfReview: z.boolean().default(false),
});
export type ApprovalsConfig = z.infer<typeof approvalsConfig>;
