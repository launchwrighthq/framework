/** @jsxImportSource react */
// The test send of a saved integration: one test event of a chosen kind now, through one postback
// or through the pixel drivers. The server keeps it in the delivery log and counts 10 an hour.
import { useConsole, useWrite } from '@launchwrighthq/console/react';
import { Button, Select, StatusBadge } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { INTEGRATION_REFUSALS } from './integrations-data.tsx';
import type { KindOption } from './postback-step.tsx';
import { usePartnerScope } from './scope.tsx';

interface TestAnswer {
  deliveryId: string;
  outcome: 'delivered' | 'failed';
  status: number | null;
  error: string | null;
}

const answerText = (a: TestAnswer): string =>
  a.outcome === 'delivered' ? `Delivered${a.status !== null ? `, ${a.status}` : ''}` : `Failed${a.status !== null ? `, ${a.status}` : ''}${a.error !== null ? `: ${a.error}` : ''}`;

export interface TestSendProps {
  integrationId: string;
  /** The postback to send through; absent for a pixel integration. */
  postbackId?: string;
  kinds: readonly KindOption[];
}

export function TestSend({ integrationId, postbackId, kinds }: TestSendProps): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const [kind, setKind] = useState(kinds[0]?.name ?? '');
  const [answer, setAnswer] = useState<TestAnswer | null>(null);
  const chosen = kinds.some((k) => k.name === kind) ? kind : (kinds[0]?.name ?? '');
  const send = useWrite(() => client.post<TestAnswer>(scope.path(`/integrations/${integrationId}/test`), { kind: chosen, ...(postbackId !== undefined ? { postbackId } : {}) }), {
    done: false,
    refusals: INTEGRATION_REFUSALS,
    onDone: setAnswer,
  });
  if (!scope.canWrite('integrations.write') || kinds.length === 0) return null;
  return (
    <div className="lw-partners-test-send">
      <Select label="Test event" options={kinds.map((k) => ({ value: k.name, label: k.label }))} value={chosen} onChange={(e) => setKind(e.currentTarget.value)} />
      <Button variant="secondary" disabled={send.busy} onClick={() => void send.run()}>
        Send test event
      </Button>
      {answer !== null ? (
        <span role="status">
          <StatusBadge tone={answer.outcome === 'delivered' ? 'success' : 'error'}>{answerText(answer)}</StatusBadge>
        </span>
      ) : null}
    </div>
  );
}
