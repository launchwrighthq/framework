import type { ReactNode } from 'react';
import { StatStrip } from '../../react/services/charts.tsx';
import { EndpointGrid } from '../../react/services/endpoint-grid.tsx';
import { CellLines, StatePill, TimeCell } from '../../react/services/grid-cells.tsx';
import { consolePage } from '../../react/services/page.mts';
import { useListTotals } from '../shared/list-totals.mts';

export const meta = consolePage({
  path: '/llm/calls',
  permission: 'llm.calls.read',
  scope: 'platform',
  nav: { group: 'platform', parent: 'llm', label: 'console.nav.llmCalls', icon: 'sparkles', order: 10 },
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

const count = (n: number): string => new Intl.NumberFormat('en-US').format(n);
const tokens = (n: number | null): string => (n === null ? '-' : count(n));

/** The calls and the failed calls of the ledger, with the error share. */
function CallFigures(): ReactNode {
  const totals = useListTotals('/llm/calls', 'status', ['', 'error'], 60_000);
  const all = totals.data?.[''] ?? 0;
  const failed = totals.data?.error ?? 0;
  return (
    <StatStrip
      label="LLM calls"
      loading={totals.data === undefined && totals.error === null}
      cells={[
        { key: 'calls', label: 'Calls', value: count(all) },
        { key: 'ok', label: 'Answered', value: count(all - failed) },
        { key: 'errors', label: 'Errors', value: count(failed), hint: all === 0 ? undefined : new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 }).format(failed / all) },
      ]}
    />
  );
}

/** The usage ledger: one row per attempt, failures included. No row holds message text. */
export default function LlmCalls(): ReactNode {
  return (
    <>
      <CallFigures />
      <EndpointGrid<CallRow>
        id="llm-calls"
        label="LLM calls"
        module="llm"
        path="/llm/calls"
        rowKey={(r) => r.id}
        filters={[
          {
            key: 'status',
            label: 'Status',
            type: 'chips',
            options: [
              { value: '', label: 'All' },
              { value: 'ok', label: 'Answered' },
              { value: 'error', label: 'Errors' },
            ],
          },
          { key: 'task', label: 'Task', type: 'text' },
          { key: 'model', label: 'Model', type: 'text' },
          { key: 'profile', label: 'Profile', type: 'text' },
          { key: 'driver', label: 'Driver', type: 'text' },
          { key: 'promptName', label: 'Prompt', type: 'text' },
          { key: 'promptHash', label: 'Prompt hash', type: 'text' },
          { key: 'tenantId', label: 'Tenant (none: no tenant)', type: 'text' },
        ]}
        columns={[
          { key: 'startedAt', label: 'Time', render: (r) => <TimeCell at={r.startedAt} /> },
          { key: 'task', label: 'Task', render: (r) => <code>{r.task}</code> },
          { key: 'model', label: 'Model', minWidth: 200, render: (r) => <CellLines lines={[r.model, `${r.profile}, ${r.driver}, link ${r.chainPosition}, try ${r.attempt}`]} /> },
          { key: 'status', label: 'Status', render: (r) => (r.status === 'ok' ? <StatePill tone="success">ok</StatePill> : <StatePill tone="error">{r.errorKind ?? 'error'}</StatePill>) },
          { key: 'stopReason', label: 'Stop reason' },
          { key: 'tokens', label: 'Tokens in and out', render: (r) => `${tokens(r.inputTokens)} / ${tokens(r.outputTokens)}` },
          { key: 'latencyMs', label: 'Latency (ms)', kind: 'number' },
          { key: 'costUsd', label: 'Cost', kind: 'money', cell: { currency: 'USD' } },
          { key: 'prompt', label: 'Prompt', render: (r) => (r.promptName === null ? '' : <CellLines lines={[r.promptName, r.promptHash]} />) },
          { key: 'tenantId', label: 'Tenant', hidden: true },
        ]}
      />
    </>
  );
}
