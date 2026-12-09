import { messageOf } from '@launchwrighthq/kernel/errors';
import { Alert, Button, Textarea } from '@launchwrighthq/ui/react';
import { type FormEvent, type ReactNode, useState } from 'react';
import type { AnswerKind } from '../types.mts';
import { AnswerChoices, type AnswerOption } from './AnswerChoices.tsx';

export type { AnswerOption };

export interface AnswerControlProps {
  kind: AnswerKind;
  /** The variants of `choice`, the labels of `label`, and the two sides of `pair` in order. */
  options: readonly AnswerOption[];
  initial?: { value: string | number; note?: string } | undefined;
  onSend(value: string | number, note: string | undefined): Promise<void>;
  /** Default "Send". */
  sendLabel?: string;
}

/** The answer controls of one kind (choice, pair, label or rating), an optional note, and Send. */
export function AnswerControl({ kind, options, initial, onSend, sendLabel }: AnswerControlProps): ReactNode {
  const [value, setValue] = useState(initial ? String(initial.value) : '');
  const [note, setNote] = useState(initial?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setBusy(true);
    setStatus(null);
    try {
      await onSend(kind === 'rating' ? Number(value) : value, note.trim() || undefined);
      setStatus({ tone: 'success', text: 'Saved.' });
    } catch (err) {
      setStatus({ tone: 'error', text: messageOf(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="lab-answer" onSubmit={(event) => void submit(event)}>
      <AnswerChoices kind={kind} options={options} value={value} onChange={setValue} />
      <Textarea label="Note (optional)" rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
      <div className="lab-answer-actions">
        <Button type="submit" disabled={value === ''} loading={busy}>
          {sendLabel ?? 'Send'}
        </Button>
        {status ? <Alert tone={status.tone}>{status.text}</Alert> : null}
      </div>
    </form>
  );
}
