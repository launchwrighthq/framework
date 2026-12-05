import { messageOf } from '@launchwrighthq/kernel/errors';
import { Alert, Button, Checkbox, Dialog, Textarea } from '@launchwrighthq/ui/react';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { resultText } from '../answers/result-text.mts';
import type { AnswerResults, VariantInfo } from '../types.mts';

export interface PickDialogProps {
  open: boolean;
  onClose(): void;
  variants: readonly VariantInfo[];
  /** The answers so far, or null when they are hidden or there are none. */
  results: AnswerResults | null;
  onPick(variants: string[], note: string | undefined): Promise<void>;
}

/** Picks one or more variants with an optional note. The answers of people show next to each variant. */
export function PickDialog({ open, onClose, variants, results, onPick }: PickDialogProps): ReactNode {
  const [chosen, setChosen] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setChosen([]);
    setNote('');
    setError(null);
  }, [open]);

  const toggle = (id: string, on: boolean): void => setChosen((list) => (on ? [...list, id] : list.filter((v) => v !== id)));
  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onPick(chosen, note.trim() || undefined);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="Pick" description="The pick takes the shots first, then writes picked to meta.json.">
      <form className="lab-dialog-form" onSubmit={(event) => void submit(event)}>
        <ul className="lab-pick-list">
          {variants.map((v) => (
            <li key={v.id}>
              <Checkbox label={`${v.id}: ${v.name}`} checked={chosen.includes(v.id)} onChange={(event) => toggle(v.id, event.target.checked)} />
              <span className="lab-muted">{results ? resultText(results.perVariant[v.id]) : 'no answers shown'}</span>
            </li>
          ))}
        </ul>
        <Textarea label="Note (optional)" hint="For a mixed pick, say what each variant gives." value={note} onChange={(event) => setNote(event.target.value)} />
        {error ? <Alert tone="error">{error}</Alert> : null}
        <div className="lab-dialog-actions">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={chosen.length === 0} loading={busy}>
            Pick
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
