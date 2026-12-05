// @launchwrighthq/approvals/console: the console endpoints of the `approvals` module.
import type { ConsoleExtension } from '@launchwrighthq/console';
import { approvalKinds, countApprovals, getApproval, listApprovals, reviewApproval } from './http/approvals.mts';

export {
  type ApprovalCountView,
  approvalCountSchema,
  type ApprovalKindView,
  approvalKindSchema,
  type ApprovalPageView,
  approvalPageSchema,
  approvalSchema,
  type ApprovalView,
} from './http/approvals.mts';

/**
 * `GET /v1/console/approvals`, `/approvals/count`, `/approvals/kinds`, `/approvals/:id` and
 * `POST /approvals/:id/review`. The leaves `approvals.read` and `approvals.review` come from
 * `approvalsProvider`. Pass it to `consoleRoutes(app, { extensions: [approvalsConsole] })`.
 */
export const approvalsConsole: ConsoleExtension = {
  module: 'approvals',
  endpoints(a) {
    a.get('/approvals', listApprovals, { id: 'console.approvals.list' });
    a.get('/approvals/count', countApprovals, { id: 'console.approvals.count' });
    a.get('/approvals/kinds', approvalKinds, { id: 'console.approvals.kinds' });
    a.get('/approvals/:id', getApproval, { id: 'console.approvals.get' });
    a.post('/approvals/:id/review', reviewApproval, { id: 'console.approvals.review' });
  },
};
