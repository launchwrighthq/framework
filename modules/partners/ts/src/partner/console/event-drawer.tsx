/** @jsxImportSource react */
// The drawer of one event on the Events page: the user, the click id and the link of the fact, and
// each delivery that it made with its outcome. With `integrations.read`, a delivery opens the
// delivery drawer, which holds its requests. The user opens the timeline of the user.
import { Button, Sheet } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { FactView } from '../../http/events.mts';
import { dayTime } from './figures.tsx';
import { type DeliveryRow, OutcomeBadge } from './integrations-data.tsx';
import { usePartnerScope } from './scope.tsx';
import { factLabel } from './user-drawer.tsx';

export interface EventDrawerProps {
  fact: FactView;
  /** The deliveries of the fact, or undefined while they load or when the viewer cannot read them. */
  deliveries: readonly DeliveryRow[] | undefined;
  kinds: ReadonlyMap<string, string>;
  linkName: (linkId: string | null) => string;
  onDelivery: (id: string) => void;
  onUser: (userId: string) => void;
  onClose: () => void;
}

export function EventDrawer({ fact, deliveries, kinds, linkName, onDelivery, onUser, onClose }: EventDrawerProps): ReactNode {
  const scope = usePartnerScope();
  const facts: Array<[string, ReactNode]> = [
    ['User', fact.userId === null ? 'Visitor' : (fact.name ?? fact.userId.slice(0, 8))],
    ['Click ID', fact.clickId ?? '-'],
    ['Link', linkName(fact.linkId)],
    ['Created', dayTime(fact.createdAt)],
  ];
  return (
    <Sheet open onClose={onClose} title={factLabel(fact.kind, kinds)} description={`Event ${fact.id.slice(0, 8)}`}>
      <dl className="lw-partners-facts">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {fact.userId !== null && scope.canRead('users.read') ? (
        <Button variant="secondary" size="sm" onClick={() => onUser(fact.userId as string)}>
          Timeline of the user
        </Button>
      ) : null}
      <h3>Deliveries</h3>
      {deliveries === undefined ? null : deliveries.length === 0 ? (
        <p className="lw-partners-muted">No integration sends this event.</p>
      ) : (
        <ul className="lw-partners-drawer-list" aria-label="Deliveries of the event">
          {deliveries.map((d) => (
            <li key={d.id}>
              <span>
                <strong>{d.integrationName}</strong>
                <small>{`${d.postbackHost ?? 'pixel'}, ${d.attempts} ${d.attempts === 1 ? 'attempt' : 'attempts'}`}</small>
              </span>
              <OutcomeBadge outcome={d.outcome} />
              {scope.canRead('integrations.read') ? (
                <Button variant="ghost" size="sm" aria-label={`Open the delivery to ${d.integrationName}`} onClick={() => onDelivery(d.id)}>
                  Open
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}
