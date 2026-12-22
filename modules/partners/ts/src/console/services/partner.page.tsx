/** @jsxImportSource react */
// One partner in the operator console: the head with the active switch, and a tab per partner page
// through the twin routes (Links holds Links and Landings, Integrations its four pages, Campaigns
// its campaign pages, Bots its bot pages under the leaf `partners.bots`), plus Terms (the Payouts
// card) and Settings: the name, the owner, the sign-in link, Log in as and the removal. The Overview tab shows the default board, read only.
import { consolePage, PageHeader, shortId, useConfirm, useConsole, useNavigate, useParams, usePoll, useSearchParams, useWrite } from '@launchwrighthq/console/react';
import { Button, Card, CopyButton, Dialog, Input, Tabs, Toggle } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { MembersPanel } from '../../partner/console/members-panel.tsx';
import { BotPanel } from '../../partner/console/partner-bot.page.tsx';
import { BotsPanel } from '../../partner/console/partner-bots.page.tsx';
import { BroadcastsPanel } from '../../partner/console/partner-broadcasts.page.tsx';
import { CampaignPanel } from '../../partner/console/partner-campaign.page.tsx';
import { CampaignsPanel } from '../../partner/console/partner-campaigns.page.tsx';
import { DomainsPanel } from '../../partner/console/partner-domains.page.tsx';
import { EventsPanel } from '../../partner/console/partner-events.page.tsx';
import { GoalsPanel } from '../../partner/console/partner-goals.page.tsx';
import { LandingsPanel } from '../../partner/console/partner-landings.page.tsx';
import { LinksPanel } from '../../partner/console/partner-links.page.tsx';
import { OverviewPanel } from '../../partner/console/partner-overview.page.tsx';
import { RealtimePanel } from '../../partner/console/partner-realtime.page.tsx';
import { PaymentsPanel } from '../../partner/console/partner-payments.page.tsx';
import { SettlementsPanel } from '../../partner/console/partner-settlements.page.tsx';
import { UsersPanel } from '../../partner/console/partner-users.page.tsx';
import { OperatorPartnerScope } from '../../partner/console/scope.tsx';
import type { PartnerView } from '../http/partners.mts';
import type { SignInLinkView } from '../http/sign-in.mts';
import { IntegrationsTab } from './integrations-tab.tsx';
import { CREATE_REFUSALS, useBrandName } from './new-partner.tsx';
import { StateBadge } from './partners.page.tsx';
import { TermsTab } from './terms-tab.tsx';

export const meta = consolePage({
  path: '/partners/:slug/:tab?',
  permission: 'partners.read',
  title: 'Partners',
});

/** The tabs of the page, in order. */
export const PARTNER_TABS = ['overview', 'realtime', 'links', 'bots', 'campaigns', 'goals', 'events', 'users', 'broadcasts', 'payments', 'settlements', 'integrations', 'domains', 'terms', 'members', 'settings'] as const;

/** The partner pages that the operator sees through the twin routes, by tab. */
const TWIN_TABS: ReadonlyArray<{ id: (typeof PARTNER_TABS)[number]; label: string; panel: () => ReactNode }> = [
  { id: 'overview', label: 'Overview', panel: () => <OverviewPanel level={2} readOnly /> },
  { id: 'realtime', label: 'Realtime', panel: () => <RealtimePanel level={2} /> },
  { id: 'links', label: 'Links', panel: () => <LinksTab /> },
  { id: 'campaigns', label: 'Campaigns', panel: () => <CampaignsTab /> },
  { id: 'goals', label: 'Goals', panel: () => <GoalsPanel level={2} /> },
  { id: 'events', label: 'Events', panel: () => <EventsPanel level={2} /> },
  { id: 'users', label: 'Users', panel: () => <UsersPanel level={2} /> },
  { id: 'broadcasts', label: 'Broadcasts', panel: () => <BroadcastsPanel level={2} /> },
  { id: 'payments', label: 'Payments', panel: () => <PaymentsPanel level={2} /> },
  { id: 'settlements', label: 'Settlements', panel: () => <SettlementsPanel level={2} /> },
];

/** The Links tab: the links, or the landings gallery on `?view=landings`. */
function LinksTab(): ReactNode {
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'landings' ? 'landings' : 'links';
  return (
    <Tabs
      label="Links"
      value={view}
      onChange={(id) => setParams(new URLSearchParams(id === 'links' ? {} : { view: id }))}
      items={[
        { id: 'links', label: 'Links', content: () => <LinksPanel level={2} /> },
        { id: 'landings', label: 'Landings', content: () => <LandingsPanel level={2} /> },
      ]}
    />
  );
}

/** The Campaigns tab: the list, or one campaign page through `?campaign=<id>`. */
function CampaignsTab(): ReactNode {
  const [params, setParams] = useSearchParams();
  const id = params.get('campaign');
  const go = (next: string | null): void => {
    const p = new URLSearchParams(params);
    if (next === null) p.delete('campaign');
    else p.set('campaign', next);
    setParams(p);
  };
  return id === null ? <CampaignsPanel level={2} onOpen={go} /> : <CampaignPanel id={id} level={2} onBack={() => go(null)} />;
}

/** The Bots tab: the list, or one bot page through `?bot=<id>`. The writes need `partners.bots`. */
function BotsTab({ slug }: { slug: string }): ReactNode {
  const [params, setParams] = useSearchParams();
  const id = params.get('bot');
  const go = (next: string | null): void => {
    const p = new URLSearchParams(params);
    if (next === null) p.delete('bot');
    else p.set('bot', next);
    setParams(p);
  };
  return (
    <OperatorPartnerScope slug={slug} write="partners.bots">
      {id === null ? <BotsPanel level={2} onOpen={go} /> : <BotPanel id={id} level={2} onBack={() => go(null)} />}
    </OperatorPartnerScope>
  );
}

const day = (iso: string): string => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

function Fact({ label, value }: { label: string; value: ReactNode }): ReactNode {
  return (
    <div className="lw-partners-fact">
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

/** The Settings tab. Each write gives the new partner to `onChange`. */
function SettingsTab({ partner, onChange }: { partner: PartnerView; onChange: (p: PartnerView | null) => void }): ReactNode {
  const { client, can } = useConsole();
  const confirm = useConfirm();
  const brand = useBrandName();
  const base = `/partners/${encodeURIComponent(partner.slug)}`;
  const [name, setName] = useState(partner.name);
  const [owner, setOwner] = useState('');
  const [link, setLink] = useState<SignInLinkView | null>(null);
  const rename = useWrite(() => client.request<PartnerView>('PATCH', base, { body: { name: name.trim() } }), { done: 'The name is saved.', onDone: onChange });
  const handOver = useWrite(() => client.put<PartnerView>(`${base}/owner`, { account: owner.trim() }), { done: 'The owner is changed.', refusals: CREATE_REFUSALS, onDone: onChange });
  const signIn = useWrite(() => client.post<SignInLinkView>(`${base}/sign-in-link`), { done: false, onDone: setLink });
  const loginAs = useWrite(() => client.post<SignInLinkView>(`${base}/login-as`), {
    done: false,
    onDone: (l) => {
      if (l.url !== null) window.open(l.url, '_blank', 'noopener');
      else setLink(l);
    },
  });
  const remove = useWrite(() => client.request<PartnerView>('DELETE', base), { done: 'The partner is removed.', onDone: () => onChange(null) });
  const writer = can('partners.write');
  const doors = can('partners.login_as');
  const askRemove = async (): Promise<void> => {
    const ok = await confirm({ title: `Remove ${partner.name}?`, body: 'The owner and the members lose the console at once. The row stays.', confirmLabel: 'Remove partner', danger: true, phrase: partner.slug });
    if (ok) await remove.run();
  };
  return (
    <>
      <Card title="Partner">
        <Input label="Name" maxLength={80} value={name} disabled={!writer} onChange={(e) => setName(e.currentTarget.value)} />
        {writer ? (
          <Button variant="secondary" onClick={() => void rename.run()} disabled={rename.busy || name.trim() === '' || name.trim() === partner.name}>
            Save
          </Button>
        ) : null}
        <Fact label="Slug" value={partner.slug} />
        {brand !== null ? <Fact label="Brand" value={brand} /> : null}
        <Fact label="Owner" value={partner.ownerName ?? partner.ownerEmail ?? partner.ownerId} />
        <Fact label="Created" value={day(partner.createdAt)} />
        {writer && doors ? (
          <>
            <Input label="New owner" hint="A user id, an email or a numeric Telegram id." value={owner} onChange={(e) => setOwner(e.currentTarget.value)} />
            <Button variant="secondary" onClick={() => void handOver.run()} disabled={handOver.busy || owner.trim() === ''}>
              Change owner
            </Button>
          </>
        ) : null}
        {doors ? (
          <div className="lw-partners-sign-in">
            <span>Sign-in</span>
            <Button variant="secondary" onClick={() => void signIn.run()} disabled={signIn.busy || partner.status !== 'active'}>
              Sign-in link
            </Button>
            <Button variant="secondary" onClick={() => void loginAs.run()} disabled={loginAs.busy || partner.status !== 'active'}>
              Log in as
            </Button>
            <p>A link for the owner signs in once within 4 hours. Log in as opens the console for you.</p>
          </div>
        ) : null}
      </Card>
      {writer ? (
        <Card title="Remove">
          <p>The owner and members lose the console at once. The row stays.</p>
          <Button variant="danger" onClick={() => void askRemove()} disabled={remove.busy}>
            Remove partner
          </Button>
        </Card>
      ) : null}
      {link !== null ? (
        <Dialog open onClose={() => setLink(null)} title="Sign-in link" description="Send it to the owner. It signs in once.">
          {link.url === null ? (
            <p>The partner console has no address here. Set config partners.host.</p>
          ) : (
            <>
              <code className="lw-partners-link">{link.url}</code>
              <p>Signs in once, until {new Date(link.expiresAt).toLocaleString()}.</p>
              <CopyButton text={link.url} label="Copy link" />
            </>
          )}
          <Button onClick={() => setLink(null)}>Done</Button>
        </Dialog>
      ) : null}
    </>
  );
}

export default function PartnerDetail(): ReactNode {
  const { client, can } = useConsole();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const { slug = '', tab = 'overview' } = useParams();
  const path = `/partners/${encodeURIComponent(slug)}`;
  const poll = usePoll((signal) => client.get<PartnerView>(path, undefined, signal), null, { key: slug });
  const active = useWrite((on: boolean) => client.post<PartnerView>(`${path}/active`, { active: on }), {
    done: false,
    onDone: (p) => poll.amend(() => p),
  });
  const p = poll.data;
  if (p === undefined) return poll.error ? <p className="lw-console-form-error">{poll.error.message}</p> : null;
  const flip = async (on: boolean): Promise<void> => {
    if (!on && !(await confirm({ title: `Turn ${p.name} off?`, body: 'The owner and the members lose the console at once.', confirmLabel: 'Turn off', danger: true }))) return;
    await active.run(on);
  };
  return (
    <>
      <PageHeader
        title={p.name}
        description={`${p.slug}, owner ${p.ownerName ?? p.ownerEmail ?? shortId(p.ownerId)}`}
        actions={
          <span className="lw-partners-head-actions">
            <StateBadge status={p.status} />
            {can('partners.write') ? <Toggle label="Active" checked={p.status === 'active'} disabled={active.busy} onChange={(on) => void flip(on)} /> : null}
          </span>
        }
      />
      <Tabs
        label="Partner pages"
        value={PARTNER_TABS.includes(tab as (typeof PARTNER_TABS)[number]) ? tab : 'overview'}
        onChange={(id) => void navigate(`${path}/${id}`, { replace: true })}
        items={[
          ...TWIN_TABS.filter((t) => t.id !== 'campaigns' || can('campaigns.read')).map((t) => ({
            id: t.id,
            label: t.label,
            content: () => (
              <OperatorPartnerScope slug={p.slug} write="partners.write">
                {t.panel()}
              </OperatorPartnerScope>
            ),
          })),
          { id: 'bots', label: 'Bots', content: () => <BotsTab slug={p.slug} /> },
          { id: 'integrations', label: 'Integrations', content: () => <IntegrationsTab slug={p.slug} /> },
          {
            id: 'domains',
            label: 'Domains',
            content: () => (
              <OperatorPartnerScope slug={p.slug} write="partners.write">
                <DomainsPanel level={2} />
              </OperatorPartnerScope>
            ),
          },
          { id: 'terms', label: 'Terms', content: () => <TermsTab slug={p.slug} /> },
          {
            id: 'members',
            label: 'Members',
            content: () => (
              <OperatorPartnerScope slug={p.slug} write="partners.write">
                <MembersPanel level={2} />
              </OperatorPartnerScope>
            ),
          },
          { id: 'settings', label: 'Settings', content: () => <SettingsTab partner={p} onChange={(next) => (next === null ? void navigate('/partners') : poll.amend(() => next))} /> },
        ]}
      />
    </>
  );
}
