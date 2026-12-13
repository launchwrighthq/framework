/** @jsxImportSource react */
// The Partner tab of the user page: the partner that the user owns or is a member of, or "Make
// partner", which opens the New partner dialog with the user as the owner.
import { defineUserTab, Link, useConsole, useNavigate, usePoll } from '@launchwrighthq/console/react';
import { Button, Card } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { PartnerView } from '../http/partners.mts';
import { NewPartnerDialog } from './new-partner.tsx';
import { StateBadge } from './partners.page.tsx';

interface PartnerOf {
  partner: PartnerView | null;
  role: 'owner' | 'member' | null;
}

function PartnerTab({ userId }: { userId: string }): ReactNode {
  const { client, can } = useConsole();
  const navigate = useNavigate();
  const [making, setMaking] = useState(false);
  const poll = usePoll((signal) => client.get<PartnerOf>(`/partner-of/${userId}`, undefined, signal), null, { key: userId });
  const found = poll.data;
  if (found === undefined) return poll.error ? <p className="lw-console-form-error">{poll.error.message}</p> : null;
  if (found.partner !== null) {
    return (
      <Card title="Partner">
        <p>
          {found.role === 'owner' ? 'Owns' : 'Member of'} <Link to={`/partners/${found.partner.slug}`}>{found.partner.name}</Link> ({found.partner.slug}) <StateBadge status={found.partner.status} />
        </p>
      </Card>
    );
  }
  return (
    <Card title="Partner">
      <p>This user belongs to no partner.</p>
      {can('partners.write') ? <Button onClick={() => setMaking(true)}>Make partner</Button> : null}
      {making ? <NewPartnerDialog owner={userId} onClose={() => setMaking(false)} onCreated={(p) => void navigate(`/partners/${p.slug}`)} /> : null}
    </Card>
  );
}

/** The Partner tab of the user page. Pass it to `ConsoleApp` in `userTabs`. */
export const partnerUserTab = defineUserTab({ id: 'partner', label: 'Partner', permission: 'partners.read', module: 'partners', order: 60, component: PartnerTab });
