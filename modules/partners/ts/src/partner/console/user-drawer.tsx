/** @jsxImportSource react */
// The drawer of one user of the partner, from the Users and the Events pages: Overview with the
// figures of the user, and Events with every fact of the user in order.
import { useConsole, usePoll } from '@launchwrighthq/console/react';
import { Alert, Sheet, Tabs, Timeline } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { FactView } from '../../http/events.mts';
import { dayTime, money, shortDay } from './figures.tsx';
import { usePartnerScope } from './scope.tsx';

export interface PartnerUserView {
  userId: string;
  name: string | null;
  email: string | null;
  joinedAt: string;
  linkId: string;
  linkCode: number;
  linkName: string;
  clickId: string | null;
  country: string | null;
  goals: number[];
  utm: Record<string, string>;
  /** Absent while the viewer may not see payments. */
  paidMinor?: number;
  columns: Record<string, string | number>;
}

/** The name of a user as the pages show it. */
export const userName = (u: { name: string | null; email?: string | null; userId: string }): string => u.name ?? u.email ?? u.userId.slice(0, 8);

/** The kinds of the facts with their labels, for the event names. */
export function useFactKinds(): Map<string, string> {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const read = usePoll((signal) => client.get<{ rows: Array<{ name: string; label: string }> }>(scope.path('/events/kinds'), undefined, signal), null, { key: scope.path(''), cacheKey: `partners.kinds:${scope.path('')}` });
  return new Map((read.data?.rows ?? []).map((k) => [k.name, k.label]));
}

/** A fact in words: `Goal met: Paid` for a goal, else the label of its kind. */
export const factLabel = (kind: string, kinds: ReadonlyMap<string, string>): string => (kind.startsWith('goal.') ? `Goal met: ${kinds.get(kind) ?? kind}` : (kinds.get(kind) ?? kind));

function Facts({ user, currency, columns }: { user: PartnerUserView; currency: string | undefined; columns: ReadonlyArray<{ name: string; label: string }> }): ReactNode {
  const utm = Object.entries(user.utm).map(([k, v]) => `${k.replace('utm_', '')} ${v}`);
  const rows: Array<[string, ReactNode]> = [
    ['Joined', shortDay(user.joinedAt)],
    ['Link', `${user.linkName} (c${user.linkCode})`],
    ['Click ID', user.clickId ?? '-'],
    ['Country', user.country ?? '-'],
    ['Goals met', user.goals.length === 0 ? 'None' : user.goals.join(', ')],
    ['UTM', utm.length === 0 ? '-' : utm.join(', ')],
    ...(currency === undefined || user.paidMinor === undefined ? [] : [['Paid', money(user.paidMinor, currency)] as [string, ReactNode]]),
    ...columns.map((c): [string, ReactNode] => [c.label, user.columns[c.name] ?? '-']),
  ];
  return (
    <dl className="lw-partners-facts">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface UserDrawerProps {
  userId: string;
  /** The currency of the partner. Absent: the drawer shows no paid sum. */
  currency?: string;
  columns?: ReadonlyArray<{ name: string; label: string }>;
  /** The tab that opens first. Default Overview. */
  tab?: 'overview' | 'events';
  onClose: () => void;
}

export function UserDrawer({ userId, currency, columns = [], tab = 'overview', onClose }: UserDrawerProps): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const kinds = useFactKinds();
  const read = usePoll((signal) => client.get<{ user: PartnerUserView; events: FactView[] }>(scope.path(`/users/${userId}`), undefined, signal), null, { key: userId });
  const data = read.data;
  const title = data === undefined ? 'User' : userName(data.user);
  const description = data === undefined ? undefined : `joined ${shortDay(data.user.joinedAt)}${data.user.country !== null ? `, ${data.user.country}` : ''}`;
  const events = [...(data?.events ?? [])].reverse().map((f) => ({ id: f.id, at: f.createdAt, title: factLabel(f.kind, kinds), body: f.clickId !== null ? `click id ${f.clickId}` : undefined }));
  return (
    <Sheet open onClose={onClose} title={title} description={description}>
      {read.error !== null ? <Alert tone="error">{read.error.message}</Alert> : null}
      {data !== undefined ? (
        <Tabs
          label="User"
          defaultValue={tab}
          items={[
            { id: 'overview', label: 'Overview', content: () => <Facts user={data.user} currency={currency} columns={columns} /> },
            { id: 'events', label: 'Events', content: () => <Timeline label="Events of the user" events={events} formatTime={(at) => dayTime(at.toISOString())} /> },
          ]}
        />
      ) : null}
    </Sheet>
  );
}
