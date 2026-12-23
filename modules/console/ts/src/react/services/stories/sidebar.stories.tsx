import { usePanelState } from '@launchwrighthq/ui/react/stories';
import { action, boolean, defineStory, multi, number, select, type Story, text } from '@launchwrighthq/ui/stories';
import { type ReactNode, useMemo } from 'react';
import type { Me } from '../../../services/wire.mts';
import type { ConsoleIconName } from '../icons.tsx';
import { consolePage, type NavMeta, type PageEntry } from '../page.mts';
import { buildRouteTable, type NavGroup } from '../route-table.mts';
import { OperatorFooter, Sidebar, SIDEBAR_CLOSED_KEY, SIDEBAR_OPEN_KEY, type SidebarProps } from '../sidebar.tsx';
import { LONG_TEXT, PageStage, SAMPLE_LOGO, sampleCall } from './page-samples.mts';
import { type StoryAnswer, StoryConsole } from './story-console.tsx';

const FROM = '@launchwrighthq/console/react';
const OPERATOR = { name: 'Robin Lane', email: 'robin@example.com', role: 'Owner' };

const PAGES: ReadonlyArray<[path: string, label: string, icon: ConsoleIconName, nav: Partial<NavMeta>]> = [
  ['/', 'Dashboard', 'gauge', { order: 10 }],
  ['/requests', 'Requests', 'inbox', { order: 20 }],
  ['/invoices', 'Invoices', 'credit-card', { order: 30, parent: 'Billing' }],
  ['/plans', 'Plans', 'tag', { order: 40, parent: 'Billing' }],
  ['/campaigns', 'Campaigns', 'megaphone', { group: 'engage' }],
  ['/members', 'Members', 'users', { group: 'setup', order: 10 }],
  ['/preferences', 'Preferences', 'settings', { group: 'setup', order: 20 }],
];
const PATHS = PAGES.map(([path]) => path);
const COUNTED = '/requests';
const BILLING = 'overview:Billing';

/** The groups of the sample pages, as the shell builds them. The Requests page has the count. */
function navOf(count: number): readonly NavGroup[] {
  const pages = PAGES.map(([path, label, icon, nav]): PageEntry => {
    const navCount = path === COUNTED ? { navCount: () => Promise.resolve(count) } : {};
    return { page: { meta: consolePage({ path, permission: null, nav: { group: 'overview', label, icon, ...nav }, ...navCount }), default: () => null } };
  });
  return buildRouteTable({ pages, permissions: [], modules: [], tenant: false }).nav;
}

interface SidebarStoryProps extends Required<Pick<SidebarProps, 'rail' | 'onRailChange' | 'open' | 'onClose'>> {
  brand: string;
  logo: boolean;
  at: string;
  count: number;
  closed: string[];
  billingOpen: boolean;
  signOut: boolean;
}

function SidebarSample({ brand, logo, count, rail: given, onRailChange, open, onClose, signOut }: SidebarStoryProps): ReactNode {
  const [rail, setRail] = usePanelState(given);
  const nav = useMemo(() => navOf(count), [count]);
  return (
    <Sidebar
      nav={nav}
      brand={logo ? { name: brand, logo: SAMPLE_LOGO } : brand}
      rail={rail}
      onRailChange={(next) => {
        setRail(next);
        onRailChange(next);
      }}
      open={open}
      onClose={onClose}
      signOut={signOut ? () => sampleCall(false) : null}
    />
  );
}

function SidebarStory(props: SidebarStoryProps): ReactNode {
  const { at, closed, billingOpen } = props;
  const answer: StoryAnswer = ({ method, path }) => {
    if (method !== 'GET') return undefined;
    if (path === `/preferences/${SIDEBAR_CLOSED_KEY}`) return { key: SIDEBAR_CLOSED_KEY, value: closed };
    if (path === `/preferences/${SIDEBAR_OPEN_KEY}`) return { key: SIDEBAR_OPEN_KEY, value: billingOpen ? [BILLING] : [] };
    return undefined;
  };
  return (
    <StoryConsole key={JSON.stringify([at, closed, billingOpen])} at={at} me={{ operator: OPERATOR }} answer={answer}>
      <PageStage box="sidebar">
        <SidebarSample {...props} />
      </PageStage>
    </StoryConsole>
  );
}

interface FooterStoryProps {
  name: string;
  email: string;
  role: string;
  signOut: 'absent' | 'works' | 'fails';
}

const orNull = (value: string): string | null => (value === '' ? null : value);

function OperatorFooterStory({ name, email, role, signOut }: FooterStoryProps): ReactNode {
  const me: Partial<Me> = { operator: { name: orNull(name), email: orNull(email), role: orNull(role) } };
  return (
    <StoryConsole key={JSON.stringify(me)} me={me}>
      <PageStage>
        <div style={{ width: 256, background: 'var(--lw-console-chrome)', color: 'var(--lw-console-chrome-text)' }}>
          <OperatorFooter signOut={signOut === 'absent' ? null : () => sampleCall(signOut === 'fails')} />
        </div>
      </PageStage>
    </StoryConsole>
  );
}

export const sidebarStories: Story[] = [
  defineStory<unknown>({
    id: 'sidebar',
    group: 'Navigation',
    component: Sidebar,
    render: SidebarStory,
    from: FROM,
    about:
      'The navigation of the console: the brand, the groups of pages and the operator. A top entry with two pages or more folds and unfolds them. A group heading closes its group. The rail and its button need a window of 1025 px or more. A narrower window shows the sidebar as a drawer with a close button.',
    controls: {
      brand: text('Console', { type: 'ConsoleBrandOption', about: 'The name in the brand row. Its first letter is the mark.' }),
      logo: boolean(false, { about: 'Of the sample: gives the brand as a name with a logo image.' }),
      rail: boolean(false, { about: 'Icons only, 64 px wide.' }),
      open: boolean(true, { about: 'False while the drawer of a narrow window is closed: the focus then skips the sidebar.' }),
      at: select(PATHS, '/', { about: 'Of the sample: the current path, which lights its entry.' }),
      count: number(7, { min: 0, about: 'Of the sample: the count of the Requests page. 0 shows no badge, and more than 99 shows 99+.' }),
      closed: multi(['engage', 'setup'], [], { about: 'Of the sample: the groups that the operator closed. A closed group keeps the entry of the current page.' }),
      billingOpen: boolean(false, { about: 'Of the sample: the operator left the Billing entry unfolded.' }),
      signOut: boolean(true, { type: '() => Promise<void>', about: 'The call of the sign-out button. This story passes a call that does nothing, or none.' }),
      onRailChange: action('onRailChange', { about: 'Called with the new rail mode on a press of the rail button.' }),
      onClose: action('onClose', { about: 'Called on the close button of the drawer and on a click on a link.' }),
    },
    presets: {
      rail: { rail: true },
      'page of a parent': { at: '/invoices' },
      'open parent': { billingOpen: true },
      'closed groups': { closed: ['engage', 'setup'] },
      'large count': { count: 240 },
      'no count': { count: 0 },
      'with logo': { logo: true },
      'no sign-out': { signOut: false },
    },
  }),
  defineStory<unknown>({
    id: 'operator-footer',
    group: 'Navigation',
    component: OperatorFooter,
    render: OperatorFooterStory,
    from: FROM,
    about: 'The signed-in operator at the end of the sidebar, with the sign-out button. With no name it shows the email, and with neither it shows the user id.',
    controls: {
      name: text(OPERATOR.name, { about: 'Of the sample: the name of the operator.' }),
      email: text(OPERATOR.email, { about: 'Of the sample: the email of the operator.' }),
      role: text(OPERATOR.role, { about: 'Of the sample: the label of the first role.' }),
      signOut: select(['absent', 'works', 'fails'], 'works', { type: '() => Promise<void>', about: 'The call of the sign-out button. This story picks a call by its end. A failure shows a toast.' }),
    },
    presets: {
      'email only': { name: '' },
      'user id only': { name: '', email: '', role: '' },
      'no sign-out': { signOut: 'absent' },
      'sign-out fails': { signOut: 'fails' },
      'long name': { name: LONG_TEXT },
    },
  }),
];
