import { Badge } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { EndpointGrid } from '../../react/services/endpoint-grid.tsx';
import { consolePage } from '../../react/services/page.mts';

export const meta = consolePage({
  path: '/llm/calls',
  permission: 'llm.calls.read',
  scope: 'platform',
  nav: { group: 'operations', label: 'console.nav.llmCalls', icon: 'activity', order: 30 },
});

// A local copy of the wire type `CallView` of `@launchwrighthq/llm/console`: the console package
// does not depend on `llm`.
interface CallRow {
  id: string;
  startedAt: string;
  task: string;
  profile: string;
  driver: string;
  model: string;
  chainPosition: number;
  attempt: number;
  status: string;
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number;
  costUsd: string | null;
  promptName: string | null;
  promptHash: string | null;
  tenantId: string | null;
  errorKind: string | null;
  stopReason: string | null;
}

const tokens = (n: number | null): string => (n === null ? '' : String(n));

/** The usage ledger: one row per attempt, failures included. No row holds message text. */
export default function LlmCalls(): ReactNode {
  return (
    <EndpointGrid<CallRow>
      id="llm-calls"
      label="LLM calls"
      module="llm"
      path="/llm/calls"
      rowKey={(r) => r.id}
      filters={[
        { key: 'task', label: 'Task', type: 'text' },
        { key: 'profile', label: 'Profile', type: 'text' },
        { key: 'driver', label: 'Driver', type: 'text' },
        { key: 'model', label: 'Model', type: 'text' },
        {
          key: 'status',
          label: 'Status',
          type: 'select',
          options: [
            { value: 'ok', label: 'ok' },
            { value: 'error', label: 'error' },
          ],
        },
        { key: 'promptName', label: 'Prompt', type: 'text' },
        { key: 'promptHash', label: 'Prompt hash', type: 'text' },
        { key: 'tenantId', label: 'Tenant (none: no tenant)', type: 'text' },
      ]}
      columns={[
        { key: 'startedAt', label: 'Time' },
        { key: 'task', label: 'Task' },
        { key: 'route', label: 'Route', render: (r) => `${r.profile} ${r.driver} ${r.model} (link ${r.chainPosition}, try ${r.attempt})` },
        { key: 'status', label: 'Status', render: (r) => (r.status === 'ok' ? <Badge tone="success">ok</Badge> : <Badge tone="error">{r.errorKind ?? 'error'}</Badge>) },
        { key: 'stopReason', label: 'Stop reason', render: (r) => r.stopReason ?? '' },
        { key: 'tokens', label: 'Tokens in and out', render: (r) => `${tokens(r.inputTokens)} / ${tokens(r.outputTokens)}` },
        { key: 'latencyMs', label: 'Latency (ms)' },
        { key: 'costUsd', label: 'Cost (USD)', render: (r) => r.costUsd ?? 'no price' },
        { key: 'prompt', label: 'Prompt', render: (r) => (r.promptName === null ? '' : `${r.promptName} ${r.promptHash ?? ''}`) },
        { key: 'tenantId', label: 'Tenant', hidden: true },
      ]}
    />
  );
}
