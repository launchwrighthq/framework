// The playground console with fixture pages, for the e2e checks of parts that no playground page
// has: a title row with `PageActions`, a sidebar parent, and a Settings section whose tabs share no
// path prefix. `fixtureConsole` of `e2e-console.mts` loads this file in place of `src/main.tsx`.
import '../../../themes/default/css/theme.css';
import {
  CONSOLE_CSS,
  ConsoleApp,
  consolePage,
  createConsoleSignInClient,
  defineWidget,
  PageActions,
  type PageEntry,
  type Translate,
  useConsole,
  usePoll,
  useWidgetData,
  type WidgetProps,
} from '@launchwrighthq/console/react';
import { BlockSkeleton, Button, Card } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { consoleAudienceCards, consolePages, consoleUserTabs } from '../../apps/console/src/console.tsx';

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

const page = (meta: Parameters<typeof consolePage>[0], component: () => ReactNode = TextPage): PageEntry => ({ page: { meta: consolePage(meta), default: component } });

const SETTINGS = { group: 'admin', label: 'Settings', icon: 'settings' };

export const FIXTURE_PAGES: readonly PageEntry[] = [
  page({ path: '/e2e-head', permission: null, title: 'Reports', description: 'One line under the page title.', nav: { group: 'operations', label: 'Head check', icon: 'file' } }, HeadPage),
  page({ path: '/e2e-reports/daily', permission: null, nav: { group: 'content', parent: 'Reports', label: 'Daily', icon: 'file', order: 50 } }),
  page({ path: '/e2e-reports/weekly', permission: null, nav: { group: 'content', parent: 'Reports', label: 'Weekly', icon: 'file', order: 51 } }),
  page({ path: '/e2e-settings', permission: null, title: 'General', nav: SETTINGS, section: 'Settings', tab: { label: 'General', order: 1 } }),
  page({ path: '/e2e-connections', permission: null, title: 'Connections', section: 'Settings', tab: { label: 'Connections', order: 2 } }),
  page({ path: '/e2e-team', permission: null, title: 'Team', section: 'Settings', tab: { label: 'Team', order: 3 } }),
];

/** The new users of one acquisition dimension in the range of the widget. */
function NewUsers({ by, range }: { by: string; range: WidgetProps['range'] }): ReactNode {
  const { client } = useConsole();
  const query = { by, mode: 'new', range: range ?? 'all' };
  const poll = usePoll((signal) => client.get<{ total: number }>('/audience/acquisition', query, signal), null, { key: JSON.stringify(query) });
  const data = useWidgetData(poll);
  return data === undefined ? <BlockSkeleton height={38} /> : <p className="lw-console-stat">{data.total}</p>;
}

/** Two dashboard widgets, each with its own range: the playground board has no widget with a range. */
export const FIXTURE_WIDGETS = [
  defineWidget({ id: 'e2e.sources', title: 'New users by source', ranges: ['7d', '30d', 'all'], defaultRange: '30d', component: ({ range }) => <NewUsers by="source" range={range} /> }),
  defineWidget({ id: 'e2e.engines', title: 'New users by engine', ranges: ['7d', '30d', 'all'], defaultRange: '30d', component: ({ range }) => <NewUsers by="engine" range={range} /> }),
];

/** The label of the fixture group; every other key falls back to English. */
const translate: Translate = (key) => (key === 'console.nav.group.admin' ? 'Admin' : key);

document.head.append(Object.assign(document.createElement('style'), { textContent: CONSOLE_CSS }));
const root = document.getElementById('root');
if (root === null) throw new Error('index.html has no #root element');
const pages = [...(await consolePages()), ...FIXTURE_PAGES];
const signIn = { client: createConsoleSignInClient({ baseUrl: '/account/auth' }) };
createRoot(root).render(
  <ConsoleApp pages={pages} userTabs={consoleUserTabs} audienceCards={consoleAudienceCards} brand="Playground" signIn={signIn} translate={translate} widgets={FIXTURE_WIDGETS} />,
);
