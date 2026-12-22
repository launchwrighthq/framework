// The playground console with fixture pages, for the e2e checks of parts that no playground page
// has: a title row with `PageActions`, a top entry with two tab pages, a Settings section whose tabs share no
// path prefix, the date controls, and the landing page of a slug (`/e2e-landing?slug=`) drawn from its page JSON. `fixtureConsole` of `e2e-console.mts` loads this file in place of `src/main.tsx`.
import '../../../themes/default/css/theme.css';
import { ConsoleApp, consolePage, createConsoleSignInClient, DateField, type NavMeta, PageActions, type PageEntry, RangeSelect, type Translate, useRangeParam } from '@launchwrighthq/console/react';
import { FunnelPicker } from '@launchwrighthq/console/react/charts';
import { createPartnersClient } from '@launchwrighthq/partners/client';
import { LandingView, useLanding } from '@launchwrighthq/partners/client/react';
import { Button, Card } from '@launchwrighthq/ui/react';
import { type ReactNode, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { consoleAudienceCards, consolePages, consoleUserTabs, consoleWidgets } from '../../apps/console/src/console.tsx';
import { BoardPage, ReadOnlyBoardPage } from './board-fixture.tsx';
import { ApplyGridPage, GridPage } from './grid-fixture.tsx';

function HeadPage(): ReactNode {
  return (
    <>
      <PageActions>
        <Button>Create report</Button>
        <Button variant="secondary">Export</Button>
      </PageActions>
      <Card title="Report card" description="One line under the card title." actions={<Button size="sm">Refresh card</Button>}>
        <p>Card body.</p>
      </Card>
    </>
  );
}

const FUNNELS = [
  { key: 'signup', label: 'Sign-up', steps: [{ key: 'visit', label: 'Visits', value: 1240 }, { key: 'join', label: 'Sign-ups', value: 512 }, { key: 'pay', label: 'Payments', value: 96 }] },
  { key: 'invite', label: 'Invites', steps: [{ key: 'sent', label: 'Sent', value: 300 }, { key: 'open', label: 'Opened', value: 120 }] },
];

/** The date controls of the kit: the range of the page in both variants, the two date fields and the funnel picker. */
function DatesPage(): ReactNode {
  const [range, setRange] = useRangeParam('7d');
  const [day, setDay] = useState('2026-12-14');
  const [at, setAt] = useState('2026-12-14T09:30');
  return (
    <>
      <RangeSelect value={range} onChange={setRange} compare={false} onCompareChange={() => undefined} />
      <Card title="Conversion" actions={<RangeSelect variant="ghost" label="Conversion range" value={range} onChange={setRange} />}>
        <FunnelPicker id="e2e-dates" label="Conversion" funnels={FUNNELS} />
      </Card>
      <Card title="Dates">
        <DateField label="Start date" value={day} onChange={setDay} />
        <DateField label="Publish at (UTC)" mode="datetime" value={at} onChange={setAt} />
      </Card>
    </>
  );
}

function TextPage(): ReactNode {
  return <p>Fixture page.</p>;
}

/** The landing page of `?slug=`: the page JSON of `GET /v1/landing/:slug`, drawn by `LandingView`. */
function LandingFixture(): ReactNode {
  const slug = new URLSearchParams(window.location.search).get('slug') ?? '';
  const client = useMemo(() => createPartnersClient(), []);
  const landing = useLanding(client, slug);
  if (landing.data !== undefined) return <LandingView page={landing.data} onOpen={() => undefined} />;
  return <p role="status">{landing.error === undefined || landing.error === null ? 'Loading the landing' : String(landing.error)}</p>;
}

const page = (meta: Parameters<typeof consolePage>[0], component: () => ReactNode = TextPage): PageEntry => ({ page: { meta: consolePage(meta), default: component } });

const SETTINGS: NavMeta = { group: 'admin', label: 'Settings', icon: 'settings' };

export const FIXTURE_PAGES: readonly PageEntry[] = [
  page({ path: '/e2e-head', permission: null, title: 'Reports', description: 'One line under the page title.', nav: { group: 'operations', label: 'Head check', icon: 'file' } }, HeadPage),
  page({ path: '/e2e-reports/daily', permission: null, nav: { group: 'content', parent: 'Reports', label: 'Daily', icon: 'file', order: 50 } }),
  page({ path: '/e2e-reports/weekly', permission: null, nav: { group: 'content', parent: 'Reports', label: 'Weekly', icon: 'file', order: 51 } }),
  page({ path: '/e2e-settings', permission: null, title: 'General', nav: SETTINGS, section: 'Settings', tab: { label: 'General', order: 1 } }),
  page({ path: '/e2e-connections', permission: null, title: 'Connections', section: 'Settings', tab: { label: 'Connections', order: 2 } }),
  page({ path: '/e2e-team', permission: null, title: 'Team', section: 'Settings', tab: { label: 'Team', order: 3 } }),
  page({ path: '/e2e-dates', permission: null, title: 'Dates' }, DatesPage),
  page({ path: '/e2e-grid', permission: null, title: 'People' }, GridPage),
  page({ path: '/e2e-grid-apply', permission: null, title: 'People' }, ApplyGridPage),
  page({ path: '/e2e-board', permission: null, title: 'Board' }, BoardPage),
  page({ path: '/e2e-board-read-only', permission: null, title: 'Dashboard' }, ReadOnlyBoardPage),
  page({ path: '/e2e-landing', permission: null, title: 'Landing' }, LandingFixture),
];

/** The label of the fixture group; every other key falls back to English. */
const translate: Translate = (key) => (key === 'console.nav.group.admin' ? 'Admin' : key);

const root = document.getElementById('root');
if (root === null) throw new Error('index.html has no #root element');
const pages = [...(await consolePages()), ...FIXTURE_PAGES];
const signIn = { client: createConsoleSignInClient({ baseUrl: '/account/auth' }) };
createRoot(root).render(
  <ConsoleApp pages={pages} userTabs={consoleUserTabs} audienceCards={consoleAudienceCards} brand="Playground" signIn={signIn} translate={translate} widgets={consoleWidgets} />,
);
