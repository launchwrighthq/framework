/** @jsxImportSource react */
// The shared filters and cells of the partner grids: the range filter, the link filter with the
// links of the partner, the user cell that opens the user drawer, and a short id with a copy button.
import { shortId, useConsole, usePoll } from '@launchwrighthq/console/react';
import { CopyButton } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { LinkView } from '../../http/links.mts';
import { PARTNER_RANGES } from './figures.tsx';
import { usePartnerScope } from './scope.tsx';

const RANGE_LABELS: Record<string, string> = { all: 'All time', today: 'Today', yesterday: 'Yesterday', '7d': 'Last 7 days', '30d': 'Last 30 days' };

/** The range filter of a grid: the partner ranges; the empty value is the first range, 30 days. */
export const RANGE_FILTER = { key: 'range', label: 'Range', type: 'select' as const, options: PARTNER_RANGES.map((r) => ({ value: r === '30d' ? '' : r, label: RANGE_LABELS[r] ?? r })) };

/** A user that opens the user drawer, or `Visitor` for a fact with no user. */
export function UserCell({ userId, name, onOpen }: { userId: string | null; name: string | null; onOpen: (userId: string) => void }): ReactNode {
  if (userId === null) return 'Visitor';
  return (
    <button
      type="button"
      className="lw-partners-link-button"
      onClick={(e) => {
        e.stopPropagation();
        onOpen(userId);
      }}
    >
      {name ?? shortId(userId)}
    </button>
  );
}

/** A long id as its two ends, with the full id in a tooltip and a button that copies it. */
export function IdCell({ id }: { id: string }): ReactNode {
  return (
    <span className="lw-partners-id" title={id}>
      <span className="lw-partners-mono">{shortId(id)}</span>
      <span className="lw-partners-id-copy" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <CopyButton text={id} label={`Copy ${id}`} />
      </span>
    </span>
  );
}

/** The links of the partner, by id, for the names in a grid and the options of a link filter. */
export function useLinks(): LinkView[] {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const read = usePoll((signal) => client.get<{ rows: LinkView[] }>(scope.path('/links'), { range: 'all', deleted: false }, signal), null, {
    key: scope.path(''),
    skip: !scope.canRead('links.read'),
  });
  return read.data?.rows ?? [];
}

export const linkFilter = (links: readonly LinkView[]) => ({ key: 'link', label: 'Link', type: 'select' as const, options: [{ value: '', label: 'All links' }, ...links.map((l) => ({ value: l.id, label: l.name }))] });
