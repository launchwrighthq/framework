// The cell of a user id in a grid: the person when `auth` knows the id, else the short id with a
// copy button, so a grid never cuts a long id in the middle.
import { CopyButton } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { shortId } from '../../react/services/cell-format.mts';
import { PersonCell } from '../../react/services/grid-cells.tsx';
import type { Person } from './people.mts';
import '../../react/services/css/cell.css';

/** A short id and a button that copies the whole id. */
export function IdCopy({ id }: { id: string }): ReactNode {
  return (
    <span className="lw-console-cell-copy">
      <code className="lw-console-cell-id" title={id}>
        {shortId(id)}
      </code>
      <CopyButton text={id} label={`Copy ${id}`} />
    </span>
  );
}

export function ActorCell({ id, person }: { id: string | null | undefined; person: Person | null | undefined }): ReactNode {
  if (person) return <PersonCell name={person.name} handle={person.email} />;
  if (id === null || id === undefined || id === '') return <span className="lw-console-cell-blank">-</span>;
  return <IdCopy id={id} />;
}
