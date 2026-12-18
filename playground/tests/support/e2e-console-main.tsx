// The playground console with fixture pages, for the e2e checks of parts that no playground page
// has: a title row with `PageActions`, a top entry with two tab pages, a Settings section whose tabs share no
// path prefix, and the landing page of a slug (`/e2e-landing?slug=`) drawn from its page JSON. `fixtureConsole` of `e2e-console.mts` loads this file in place of `src/main.tsx`.
import '../../../themes/default/css/theme.css';
import { CONSOLE_CSS, ConsoleApp, consolePage, createConsoleSignInClient, type NavMeta, PageActions, type PageEntry, type Translate } from '@launchwrighthq/console/react';
import { createPartnersClient } from '@launchwrighthq/partners/client';
import { LandingView, useLanding } from '@launchwrighthq/partners/client/react';
import { Button, Card } from '@launchwrighthq/ui/react';
import { type ReactNode, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import { consoleAudienceCards, consolePages, consoleUserTabs, consoleWidgets } from '../../apps/console/src/console.tsx';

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
  page({ path: '/e2e-landing', permission: null, title: 'Landing' }, LandingFixture),
];

/** The label of the fixture group; every other key falls back to English. */
const translate: Translate = (key) => (key === 'console.nav.group.admin' ? 'Admin' : key);

document.head.append(Object.assign(document.createElement('style'), { textContent: CONSOLE_CSS }));
const root = document.getElementById('root');
if (root === null) throw new Error('index.html has no #root element');
const pages = [...(await consolePages()), ...FIXTURE_PAGES];
const signIn = { client: createConsoleSignInClient({ baseUrl: '/account/auth' }) };
createRoot(root).render(
  <ConsoleApp pages={pages} userTabs={consoleUserTabs} audienceCards={consoleAudienceCards} brand="Playground" signIn={signIn} translate={translate} widgets={consoleWidgets} />,
);
