/** @jsxImportSource react */
// The React twin of ../solid/kit.tsx: the same cases under the same names.
import Plus from 'lucide-react/icons/plus';
import { useState, type ReactNode } from 'react';
import { createToastStore } from '../../../src/services/toasts.mts';
import {
  Alert,
  AlertDialog,
  Avatar,
  Badge,
  BlockSkeleton,
  Breadcrumb,
  Button,
  Card,
  ChartSkeleton,
  Checkbox,
  CodeInput,
  CodePanel,
  ConfirmDialog,
  CopyButton,
  Count,
  Dialog,
  EmptyState,
  InfoTooltip,
  Input,
  FactsProvider,
  KitProvider,
  ListSkeleton,
  MapSkeleton,
  Menu,
  MultiSelect,
  OverflowText,
  PageHeader,
  Pager,
  Popover,
  RadioGroup,
  ReasonDialog,
  RelativeTime,
  SearchableSelect,
  SectionHead,
  Select,
  Sheet,
  SheetFooter,
  Skeleton,
  Spinner,
  StatCard,
  StatusBadge,
  Stepper,
  TableSkeleton,
  Tabs,
  Textarea,
  Timeline,
  Toaster,
  Toggle,
  ToggleGroup,
  Tooltip,
  useCloseGuard,
  useOverlayClose,
} from '../../../src/react/index.mts';
import { QrCode } from '../../../src/react/services/qr.tsx';
import { CASE_DATA, SHEET_SIZES, closeGuard, log } from '../cases.mts';

function ToasterCase(): ReactNode {
  const [store] = useState(() => {
    const s = createToastStore({ setTimer: () => 0, clearTimer: () => undefined });
    s.push({ message: 'Saved' });
    s.push({ message: 'Upload failed', tone: 'error' });
    s.push({ message: 'Quota almost used', tone: 'warning' });
    return s;
  });
  return <Toaster store={store} />;
}

function DialogHarness(): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button id="opener" onClick={() => setOpen(true)}>
        Open
      </button>
      <Dialog open={open} title="Rename" onClose={() => setOpen(false)}>
        <button id="first">One</button>
        <button id="last">Two</button>
      </Dialog>
    </div>
  );
}

function ToastOverDialog(): ReactNode {
  const [store] = useState(() => createToastStore({ setTimer: () => 0, clearTimer: () => undefined }));
  return (
    <div>
      <DialogHarness />
      <Toaster store={store} placement="bottom" />
    </div>
  );
}

function SheetHarness(): ReactNode {
  const [sheet, setSheet] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [other, setOther] = useState(false);
  return (
    <div>
      <button id="opener" onClick={() => setSheet(true)}>
        Open
      </button>
      <Sheet open={sheet} title="Details" onClose={() => setSheet(false)}>
        <button id="nested" onClick={() => setDialog(true)}>
          Nested
        </button>
        <button id="swap" onClick={() => setOther(true)}>
          Swap
        </button>
        <Dialog open={dialog} title="Confirm" onClose={() => setDialog(false)}>
          <button>Inner</button>
        </Dialog>
      </Sheet>
      <Sheet open={other} exclusive title="Other" onClose={() => setOther(false)}>
        <button>Other body</button>
      </Sheet>
    </div>
  );
}

function GuardedPart(): ReactNode {
  useCloseGuard(() => {
    log.push('asked');
    return closeGuard.answer();
  });
  const close = useOverlayClose();
  return (
    <button id="cancel" onClick={close}>
      Cancel
    </button>
  );
}

function GuardHarness(): ReactNode {
  const [sheet, setSheet] = useState(false);
  const [dialog, setDialog] = useState(false);
  return (
    <div>
      <button id="open-sheet" onClick={() => setSheet(true)}>
        Sheet
      </button>
      <button id="open-dialog" onClick={() => setDialog(true)}>
        Dialog
      </button>
      <Sheet open={sheet} title="Draft" onClose={() => setSheet(false)}>
        <GuardedPart />
      </Sheet>
      <Dialog open={dialog} title="Rename" onClose={() => setDialog(false)}>
        <GuardedPart />
      </Dialog>
    </div>
  );
}

function SearchHarness(): ReactNode {
  const [value, setValue] = useState<string | null>('zrh');
  return (
    <div>
      <SearchableSelect id="city" label="City" options={CASE_DATA.cities} value={value} onChange={setValue} emptyText="No city" />
      <output id="chosen">{value}</output>
    </div>
  );
}

function MultiSelectCase(): ReactNode {
  const [value, setValue] = useState<string[]>(['free']);
  return <MultiSelect label="Plans" options={CASE_DATA.plans} value={value} onChange={setValue} />;
}

function ReasonHarness(): ReactNode {
  const [open, setOpen] = useState(true);
  return (
    <ReasonDialog
      open={open}
      onClose={() => setOpen(false)}
      title="Block user"
      reasonLabel="Reason"
      confirmLabel="Block"
      danger
      onConfirm={(reason) => {
        log.push(reason);
        setOpen(false);
      }}
    />
  );
}

function ConfirmHarness({ phrase }: { phrase?: string }): ReactNode {
  const [open, setOpen] = useState(true);
  return (
    <ConfirmDialog
      open={open}
      phrase={phrase}
      onClose={() => {
        log.push('cancel');
        setOpen(false);
      }}
      title="Delete key"
      description="Apps that use it stop working"
      confirmLabel="Delete"
      danger
      onConfirm={() => {
        log.push('confirm');
        setOpen(false);
      }}
    />
  );
}

function AlertHarness(): ReactNode {
  const [open, setOpen] = useState(true);
  return (
    <AlertDialog
      open={open}
      onClose={() => {
        log.push('ok');
        setOpen(false);
      }}
      title="Key copied"
    >
      <p>Store it now</p>
    </AlertDialog>
  );
}

export const cases: Record<string, () => ReactNode> = {
  copyInRow: () => (
    <div id="row" onClick={() => log.push('row')}>
      <CopyButton text="lw_key" copy={async (text) => void log.push(`copy ${text}`)} />
    </div>
  ),
  confirmHarness: () => <ConfirmHarness />,
  confirmPhraseHarness: () => <ConfirmHarness phrase={CASE_DATA.phrase} />,
  alertHarness: () => <AlertHarness />,
  confirmTextHarness: () => (
    <KitProvider text={CASE_DATA.text}>
      <ConfirmHarness phrase={CASE_DATA.phrase} />
    </KitProvider>
  ),
  alertTextHarness: () => (
    <KitProvider text={CASE_DATA.text}>
      <AlertHarness />
    </KitProvider>
  ),
  qr: () => <QrCode value={CASE_DATA.qr} label="Scan to sign in" size={160} />,
  sheet: () => (
    <Sheet open side="bottom" title="Filters" description="Narrow the list" closeLabel="Close filters" onClose={() => undefined}>
      <p>Body</p>
    </Sheet>
  ),
  sheetSizes: () => (
    <>
      {SHEET_SIZES.map((size) => (
        <Sheet key={size} open size={size} title={size} onClose={() => undefined} />
      ))}
      <Sheet open side="left" size="lg" title="left" onClose={() => undefined} />
      <Sheet open side="bottom" size="lg" title="bottom" onClose={() => undefined} />
      <Sheet open title="none" onClose={() => undefined} />
    </>
  ),
  sheetFooter: () => (
    <Sheet open title="New item" onClose={() => undefined}>
      <form>
        <SheetFooter className="mine">
          <span>Step 1 of 2</span>
          <Button>Save</Button>
        </SheetFooter>
      </form>
    </Sheet>
  ),
  sheetHarness: () => <SheetHarness />,
  guardHarness: () => <GuardHarness />,
  popover: () => (
    <Popover label="Filters" title="Filter panel">
      <button id="inside">Apply</button>
    </Popover>
  ),
  textarea: () => <Textarea id="note" label="Note" hint="Plain text" error="Too long" />,
  searchHarness: () => <SearchHarness />,
  multiSelect: () => <MultiSelectCase />,
  toggleGroup: () => <ToggleGroup label="View" items={CASE_DATA.views} value="week" onChange={() => undefined} />,
  radioGroup: () => <RadioGroup legend="Plan" name="plan" items={CASE_DATA.plans} value="pro" onChange={() => undefined} />,
  codeInput: () => <CodeInput id="otp" label="Code" length={4} value="12" onChange={() => undefined} />,
  copyButton: () => <CopyButton text="lw_key" label="Copy key" copy={() => Promise.resolve()} />,
  reasonHarness: () => <ReasonHarness />,
  pageHeader: () => (
    <PageHeader
      title="Users"
      description="Everyone who signed up"
      breadcrumb={<Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Users' }]} />}
      actions={<Button>Invite</Button>}
    />
  ),
  emptyState: () => <EmptyState icon={<Plus aria-hidden="true" />} title="No users" description="Nobody matches the filters" actions={<Button>Clear filters</Button>} />,
  timeline: () => <Timeline label="History" events={CASE_DATA.events} formatTime={(at) => at.toISOString().slice(11, 16)} />,
  statCard: () => <StatCard label="Revenue" value="1,200" hint="Last 7 days" corner={<span>+4%</span>} icon={<svg data-glyph="revenue" />} />,
  statCardLoading: () => <StatCard label="Revenue" value="1,200" loading />,
  statusBadge: () => <StatusBadge tone="success">Active</StatusBadge>,
  alert: () => (
    <Alert tone="warning" title="Quota" action={<Button>Upgrade</Button>}>
      90% used
    </Alert>
  ),
  relativeTime: () => <RelativeTime at={CASE_DATA.at} now={() => CASE_DATA.now} tickMs={0} locale="en" />,
  codePanel: () => <CodePanel label="curl" code="curl -X POST /v1/users" />,
  tableSkeleton: () => (
    <table>
      <TableSkeleton rows={2} columns={[{}, { align: 'end' }, { blank: true }]} />
    </table>
  ),
  tableSkeletonCount: () => (
    <table>
      <TableSkeleton columns={3} />
    </table>
  ),
  listSkeleton: () => <ListSkeleton rows={3} />,
  chartSkeleton: () => <ChartSkeleton height={160} legend={4} />,
  chartSkeletonLine: () => <ChartSkeleton kind="line" />,
  chartSkeletonFunnel: () => <ChartSkeleton kind="funnel" height={160} legend={4} />,
  chartSkeletonSpark: () => <ChartSkeleton kind="spark" height={48} />,
  mapSkeleton: () => <MapSkeleton width={960} height={470} paths={['M0 0L10 0L10 10Z', 'M20 20L30 20L30 30Z']} />,
  mapSkeletonBlock: () => <MapSkeleton width={960} height={470} />,
  blockSkeleton: () => <BlockSkeleton height={96} />,
  cardRefreshing: () => (
    <Card title="Usage" refreshing>
      <p>42 calls</p>
    </Card>
  ),
  spinner: () => <Spinner label="Saving" />,
  pager: () => <Pager label="Pages" page={5} pages={10} onChange={() => undefined} />,
  stepper: () => <Stepper label="Setup" steps={['Account', 'Plan', 'Pay']} current={1} />,
  infoTooltip: () => <InfoTooltip text="Counted in UTC" />,
  overflowText: () => <OverflowText text="A long name" />,
  cardActions: () => (
    <Card title="Usage" description="This month" actions={<Button>Export</Button>}>
      <p>42 calls</p>
    </Card>
  ),
  button: () => (
    <Button variant="danger" size="sm" loading>
      Save
    </Button>
  ),
  buttonIcon: () => <Button icon={<Plus aria-hidden="true" />}>New item</Button>,
  input: () => <Input id="email" type="email" label="Email" hint="We never share it" error="Required" />,
  select: () => <Select id="plan" label="Plan" placeholder="Pick one" options={CASE_DATA.plans} defaultValue="" />,
  selectError: () => <Select id="plan" label="Plan" options={CASE_DATA.plans} error="Choose a plan" />,
  checkbox: () => <Checkbox label="Accept" defaultChecked />,
  toggle: () => <Toggle label="Wi-Fi" defaultChecked />,
  dialog: () => (
    <Dialog open title="Delete file" description="This cannot be undone" onClose={() => undefined}>
      <Button>Cancel</Button>
    </Dialog>
  ),
  closedDialog: () => <Dialog open={false} title="Hidden" onClose={() => undefined} />,
  toast: () => <ToasterCase />,
  tooltip: () => <Tooltip content="Copy link">{(trigger) => <button {...trigger}>Copy</button>}</Tooltip>,
  tabs: () => <Tabs label="Settings" items={CASE_DATA.tabs.map((t) => ({ ...t, content: () => <p>{t.label} panel</p> }))} />,
  menu: () => <Menu label="Actions" items={CASE_DATA.menu.map((m) => ({ ...m, onSelect: () => log.push(m.id) }))} />,
  menuAllDisabled: () => <Menu label="Actions" items={CASE_DATA.menu.map((m) => ({ ...m, disabled: true, onSelect: () => log.push(m.id) }))} />,
  countLabel: () => <Count value={1284} label="projects" />,
  countZero: () => <Count value={0} />,
  countGerman: () => <Count value={1284} locale="de-DE" />,
  countPageLocale: () => (
    <FactsProvider locale="de-DE">
      <Count value={1284} />
    </FactsProvider>
  ),
  countLoading: () => <Count value={null} label="projects" />,
  countNone: () => <Count value={undefined} />,
  tabCounts: () => <Tabs label="Owner" items={CASE_DATA.tabCounts.map((t) => ({ ...t, content: () => <p>{t.label} panel</p> }))} />,
  badge: () => <Badge tone="error">3</Badge>,
  avatarInitials: () => <Avatar name="Ada Lovelace" />,
  avatarImage: () => <Avatar name="Ada Lovelace" src="/ada.png" size="lg" />,
  skeleton: () => <Skeleton width="120px" shape="circle" />,
  card: () => (
    <Card title="Usage">
      <p>42 calls</p>
    </Card>
  ),
  sectionHeadPage: () => (
    <SectionHead
      level={1}
      title="Account overview"
      description="Your accounts in one place"
      hint="Counted in UTC"
      status={<Badge tone="success">live</Badge>}
      actions={<Button>Manage accounts</Button>}
    />
  ),
  sectionHeadWidget: () => <SectionHead level="h3" title="Failures by action" />,
  sectionHeadDefault: () => <SectionHead title="Recent activity" />,
  cardNodeTitle: () => (
    <Card
      title={
        <span>
          Recent <em>activity</em>
        </span>
      }
      hint="Last 30 days"
      actions={<Button>View all jobs</Button>}
    >
      <p>42 calls</p>
    </Card>
  ),
  themed: () => (
    <KitProvider components={{ button: { root: 'brand-button' } }}>
      <Button>Go</Button>
    </KitProvider>
  ),
  dialogHarness: () => <DialogHarness />,
  toastOverDialog: () => <ToastOverDialog />,
};
