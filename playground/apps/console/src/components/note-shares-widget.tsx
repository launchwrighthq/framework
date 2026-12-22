// A product widget of the dashboard: the new users that came from a shared note link in the range
// of the widget. It reads the same source figures as the Audience card `note-shares-card.tsx`.
import { defineWidget, useConsole, usePoll, useWidgetData, type WidgetProps } from '@launchwrighthq/console/react';
import { BlockSkeleton } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { noteShareUsers, type SourceFigures } from './note-shares-card.tsx';

/** One figure at the size of `lw-console-stat`: 32 px type at line height 1.2. */
const STAT_PLACEHOLDER = <BlockSkeleton height={38} />;

function NoteSharesBody({ range }: WidgetProps): ReactNode {
  const { client } = useConsole();
  const query = { by: 'source', mode: 'new', range: range ?? 'all' };
  const poll = usePoll((signal) => client.get<SourceFigures>('/audience/acquisition', query, signal), null, { key: JSON.stringify(query) });
  const data = useWidgetData(poll);
  if (data === undefined) return STAT_PLACEHOLDER;
  return (
    <p>
      <span className="lw-console-stat">{noteShareUsers(data)}</span> of {data.total} new users
    </p>
  );
}

export const noteSharesWidget = defineWidget({
  id: 'notes.shared-users',
  title: 'Users from shared notes',
  hint: 'New users whose first visit came from a shared note link.',
  group: 'console.nav.group.audience',
  icon: 'link',
  module: 'audience',
  permission: 'audience.read',
  ranges: ['7d', '30d', 'all'],
  defaultRange: '30d',
  // The acquisition read takes the listed ranges only.
  customRange: false,
  placeholder: STAT_PLACEHOLDER,
  component: NoteSharesBody,
});
