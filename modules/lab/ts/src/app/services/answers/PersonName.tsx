import { Button, Input } from '@launchwrighthq/ui/react';
import { type FormEvent, type ReactNode, useState } from 'react';
import { useLab } from '../context.mts';

/** "You: <name>" with a Change button, or a field for the name when the browser has none. */
export function PersonName(): ReactNode {
  const { person, setPerson } = useLab();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(person ?? '');
  const [error, setError] = useState<string | undefined>(undefined);

  if (person && !editing) {
    return (
      <p className="lab-person">
        <span>{`You: ${person}`}</span>
        <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
          Change
        </Button>
      </p>
    );
  }
  const save = (event: FormEvent): void => {
    event.preventDefault();
    if (!setPerson(draft.trim())) {
      setError('Use letters, digits, - and _ only, 40 characters at most.');
      return;
    }
    setError(undefined);
    setEditing(false);
  };
  return (
    <form className="lab-person-form" onSubmit={save}>
      <Input label="Your name" hint="The browser keeps it for your answers." value={draft} error={error} onChange={(event) => setDraft(event.target.value)} />
      <Button type="submit" size="sm" disabled={draft.trim() === ''}>
        Save
      </Button>
    </form>
  );
}
