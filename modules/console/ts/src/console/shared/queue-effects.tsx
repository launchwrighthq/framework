// The effects of the queue page: one effect with the operator decision on an `uncertain` one, and
// the escalated effects across jobs.
import type { EffectDecisionView, EscalatedEffectPageView, QueueEffectView } from '../../services/queue-wire.mts';
import { Button, Card, CodePanel, Input } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { QueueEffectState } from '../../services/queue-rules.mts';
import { useConfirm } from '../../react/services/confirm.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll, useWrite } from '../../react/services/data.mts';
import { type PillTone, StatePill } from '../../react/services/grid-cells.tsx';
import { checkJson, JsonEditor } from '../../react/services/json-editor.tsx';

const EFFECT_TONE: Record<QueueEffectState, PillTone> = { reserved: 'neutral', submitted: 'info', confirmed: 'success', failed: 'error', uncertain: 'warning' };

export const json = (value: unknown): string => JSON.stringify(value ?? null, null, 2);

function EffectDecision({ effect, onDone }: { effect: QueueEffectView; onDone: () => void }): ReactNode {
  const { client } = useConsole();
  const confirm = useConfirm();
  const [reason, setReason] = useState('');
  const [result, setResult] = useState('');
  const decide = useWrite((body: Record<string, unknown>) => client.post<EffectDecisionView>(`/queue/effects/${effect.id}/decide`, body), {
    onDone,
    refusals: { 'queue.effect.state': 'The effect was settled first. The page shows its state now.' },
  });
  const ask = async (decision: 'confirmed' | 'failed'): Promise<void> => {
    // The editor shows the parse error under the text, so a bad result only stops the confirm.
    const parsed = decision === 'confirmed' && result.trim() !== '' ? checkJson(result) : null;
    if (parsed !== null && !parsed.ok) return;
    const title = decision === 'confirmed' ? `Mark ${effect.name} as done at the provider?` : `Mark ${effect.name} as not done?`;
    if (await confirm({ title, danger: decision === 'failed' })) await decide.run({ decision, reason, ...(parsed?.ok ? { result: parsed.value } : {}) });
  };
  return (
    <>
      <Input label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} error={decide.fields.reason?.[0]} />
      <JsonEditor label="Result for a confirm (JSON, optional)" value={result} onChange={setResult} rows={4} />
      <div className="lw-console-actions">
        <Button variant="danger" loading={decide.busy} onClick={() => void ask('failed')}>
          Mark not done
        </Button>
        <Button loading={decide.busy} onClick={() => void ask('confirmed')}>
          Confirm done
        </Button>
      </div>
    </>
  );
}

export function EffectCard({ effect, onDone, children }: { effect: QueueEffectView; onDone: () => void; children?: ReactNode }): ReactNode {
  const { can } = useConsole();
  return (
    <Card title={effect.name} description={`Key ${effect.key}, policy ${effect.policy}`}>
      <p>
        <StatePill tone={EFFECT_TONE[effect.state]}>{effect.state}</StatePill> {effect.escalated ? <StatePill tone="error">escalated</StatePill> : null} Calls {effect.calls}, checks{' '}
        {effect.checks}
        {effect.settledAt ? `, settled at ${effect.settledAt}` : ''}
      </p>
      {children}
      {effect.lastError ? <p className="lw-console-form-error">{effect.lastError}</p> : null}
      {effect.result !== null ? <CodePanel label="Result" code={json(effect.result)} /> : null}
      {effect.state === 'uncertain' && can('console.queue.write') ? <EffectDecision effect={effect} onDone={onDone} /> : null}
    </Card>
  );
}

/** The escalated effects of every job the operator can see. Nothing renders when there is none. */
export function EscalatedEffects({ open }: { open: (jobId: string) => void }): ReactNode {
  const { client } = useConsole();
  const poll = usePoll((signal) => client.get<EscalatedEffectPageView>('/queue/effects/escalated', { pageSize: 50 }, signal), 15_000);
  const page = poll.data;
  if (page === undefined || page.total === 0) return null;
  return (
    <section aria-label="Escalated effects" className="lw-console-stack">
      <h2>Escalated effects ({page.total})</h2>
      {page.rows.map((e) => (
        <EffectCard key={e.id} effect={e} onDone={poll.refresh}>
          {e.jobId === null ? (
            <p>No job: an outbox listener made it.</p>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => open(e.jobId as string)}>
              {`Open job ${e.jobKind ?? e.jobId} (${e.jobState ?? 'gone'})`}
            </Button>
          )}
        </EffectCard>
      ))}
    </section>
  );
}
