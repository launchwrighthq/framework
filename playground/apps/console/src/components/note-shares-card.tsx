// A product card of the Audience page: the new users that came from a shared note link, read from
// the source figures of the `audience` module. `console.tsx` places it after the source card.
import type { AudienceCardDef, AudienceCardProps } from '@launchwrighthq/console/react';
import { useConsole, usePoll } from '@launchwrighthq/console/react';
import { Card } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';

/** The source of the playground rule `note-share` (`apps/api/src/domain/audience/extension.mts`). */
const NOTE_SHARE = 'note-share';

/** The answer of `GET /v1/console/audience/acquisition?by=source`. */
export interface SourceFigures {
  total: number;
  rows: Array<{ key: string; value: number }>;
}

/** The new users of the source `note-share` in `figures`. */
export function noteShareUsers(figures: SourceFigures): number {
  return figures.rows.find((r) => r.key === NOTE_SHARE)?.value ?? 0;
}

export function NoteSharesCard({ tenant, range }: AudienceCardProps): ReactNode {
  const { client } = useConsole();
  const query = { range, by: 'source', mode: 'new', ...(tenant === null ? {} : { tenant }) };
  const poll = usePoll((signal) => client.get<SourceFigures>('/audience/acquisition', query, signal), null, { key: JSON.stringify(query) });
  const shared = poll.data === undefined ? 0 : noteShareUsers(poll.data);
  return (
    <Card title="Users from shared notes" description="New users whose first visit came from a shared note link.">
      <p aria-busy={poll.loading}>{poll.error ? poll.error.message : `${shared} of ${poll.data?.total ?? 0} new users`}</p>
    </Card>
  );
}

export const noteSharesCard: AudienceCardDef = { id: 'note-shares', after: 'source', component: NoteSharesCard };
