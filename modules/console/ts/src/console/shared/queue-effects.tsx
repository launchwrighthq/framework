// The effects of the queue page: one effect with the operator decision on an `uncertain` one, and
// the escalated effects across jobs.
import type { EffectDecisionView, EscalatedEffectPageView, QueueEffectView } from '../../services/queue-wire.mts';
import { Badge, type BadgeTone, Button, Card, CodePanel, Input, Textarea } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { QueueEffectState } from '../../services/queue-rules.mts';
import { errorText } from '../../react/services/client.mts';
import { useConfirm } from '../../react/services/confirm.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll, useWrite } from '../../react/services/data.mts';

const EFFECT_TONE: Record<QueueEffectState, BadgeTone> = { reserved: 'neutral', submitted: 'info', confirmed: 'success', failed: 'error', uncertain: 'warning' };

export const json = (value: unknown): string => JSON.stringify(value ?? null, null, 2);

function parseResult(text: string): { value?: unknown; error?: string } {
  if (text.trim() === '') return {};
  try {
    return { value: JSON.parse(text) as unknown };
  } catch (err) {
    return { error: `The result is not JSON: ${errorText(err)}` };
  }
}

function EffectDecision({ effect, onDone }: { effect: QueueEffectView; onDone: () => void }): ReactNode {
  const { client } = useConsole();
  const confirm = useConfirm();
  const [reason, setReason] = useState('');
  const [result, setResult] = useState('');
  const [bad, setBad] = useState<string | undefined>(undefined);
  const decide = useWrite((body: Record<string, unknown>) => client.post<EffectDecisionView>(`/queue/effects/${effect.id}/decide`, body), {
    onDone,
    refusals: { 'queue.effect.state': 'The effect was settled first. The page shows its state now.' },
  });
  const ask = async (decision: 'confirmed' | 'failed'): Promise<void> => {
    const parsed = decision === 'confirmed' ? parseResult(result) : {};
    setBad(parsed.error);
    if (parsed.error !== undefined) return;
    const title = decision === 'confirmed' ? `Mark ${effect.name} as done at the provider?` : `Mark ${effect.name} as not done?`;
    if (await confirm({ title, danger: decision === 'failed' })) await decide.run({ decision, reason, ...('value' in parsed ? { result: parsed.value } : {}) });
  };
  return (
    <>
      <Input label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} error={decide.fields.reason?.[0]} />
      <Textarea label="Result for a confirm (JSON, optional)" value={result} onChange={(e) => setResult(e.target.value)} error={bad} />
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
        <Badge tone={EFFECT_TONE[effect.state]}>{effect.state}</Badge> {effect.escalated ? <Badge tone="error">escalated</Badge> : null} Calls {effect.calls}, checks{' '}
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
