import { Button, SectionHead } from '@launchwrighthq/ui/react';
import { useOverlay } from '@launchwrighthq/ui/react/stories';
import { action, boolean, defineStory, json, multi, select, type Story, text } from '@launchwrighthq/ui/stories';
import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { BarList } from '../bar-list.tsx';
import { EntityDialog, WidgetBoard, WidgetDrawer } from '../board.tsx';
import { ChipPicker } from '../form-layout.tsx';
import { PageActionsContext, usePageActionsSlot } from '../page-actions.tsx';
import { DASHBOARD_LAYOUT_KEY, defineWidget, type WidgetDef, type WidgetPickerProps, type WidgetProps } from '../widgets.tsx';
import { PageStage } from './page-samples.mts';
import { type StoryAnswer, StoryConsole } from './story-console.tsx';

const PROJECTS = [
  { value: 'north', label: 'North office' },
  { value: 'south', label: 'South office' },
  { value: 'east', label: 'East office' },
];
const PROJECT_IDS = PROJECTS.map((project) => project.value);
const COUNTRIES = [
  { key: 'de', label: 'Germany', value: 4210, share: 0.421 },
  { key: 'fr', label: 'France', value: 2380, share: 0.238 },
  { key: 'es', label: 'Spain', value: 1640, share: 0.164 },
];
const ORDERS: Readonly<Record<string, string>> = { today: '42', '7d': '1,284', '30d': '5,310' };
const REVENUE: Readonly<Record<string, string>> = { north: '$12,400', south: '$8,150', east: '$4,900' };

const Figure = ({ children }: { children: ReactNode }): ReactNode => <p className="lw-console-stat">{children}</p>;

function ProjectPicker({ value, onChange }: WidgetPickerProps): ReactNode {
  return <ChipPicker label="Project" options={PROJECTS} value={value ?? ''} onChange={onChange} />;
}

const REVENUE_WIDGET = defineWidget({
  id: 'projects.revenue',
  title: 'Project revenue',
  hint: 'The paid invoices of one project',
  group: 'Projects',
  icon: 'wallet',
  h: 2,
  entity: {
    description: 'Pick the project that this widget shows.',
    Picker: ProjectPicker,
    Label: ({ entity }) => <span>{PROJECTS.find((project) => project.value === entity)?.label ?? entity}</span>,
  },
  component: ({ entity }: WidgetProps) => <Figure>{REVENUE[entity ?? ''] ?? '$0'}</Figure>,
});

const WIDGETS: readonly WidgetDef[] = [
  defineWidget({
    id: 'orders.count',
    title: 'Orders',
    hint: 'The paid orders in the range',
    group: 'Sales',
    icon: 'receipt',
    h: 2,
    ranges: ['today', '7d', '30d'],
    defaultRange: '7d',
    customRange: false,
    component: ({ range }: WidgetProps) => <Figure>{ORDERS[range ?? '7d'] ?? '0'}</Figure>,
  }),
  defineWidget({ id: 'requests.open', title: 'Open requests', hint: 'The requests that wait for an answer', group: 'Team', icon: 'inbox', h: 2, component: () => <Figure>7</Figure> }),
  defineWidget({
    id: 'visitors.countries',
    title: 'Visitors by country',
    group: 'Traffic',
    icon: 'globe',
    span: 2,
    fit: true,
    component: () => <BarList label="Visitors by country" rows={COUNTRIES} />,
  }),
  defineWidget({ id: 'team.note', title: 'Team note', hint: 'One line for every operator', group: 'Team', icon: 'pencil', h: 2, hidden: true, component: () => <p>The office is closed on 24 December.</p> }),
  REVENUE_WIDGET,
];
const WIDGET_IDS = WIDGETS.map((widget) => widget.id);
const DEFAULT_IDS = WIDGETS.filter((widget) => widget.hidden !== true && widget.entity === undefined).map((widget) => widget.id);
const widgetsOf = (ids: readonly string[]): WidgetDef[] => WIDGETS.filter((widget) => ids.includes(widget.id));

const OWN_LAYOUT = {
  items: [
    { id: 'visitors.countries', x: 0, y: 0, w: 2, h: 3 },
    { id: 'projects.revenue', entity: 'north', x: 2, y: 0, w: 1, h: 2 },
    { id: 'projects.revenue', entity: 'south', x: 3, y: 0, w: 1, h: 2 },
  ],
  removed: ['orders.count', 'requests.open'],
};

/** The buttons that a start mode of the board story presses, in turn. */
const STARTS = {
  view: [],
  edit: ['.lw-console-board-action:not(:disabled)'],
  drawer: ['.lw-console-board-action:not(:disabled)', '[aria-haspopup="dialog"][aria-expanded="false"]'],
} satisfies Record<string, readonly string[]>;
type Start = keyof typeof STARTS;

/** Presses each button of `start` once it is there. The board holds its edit mode itself, and no prop sets it. */
function usePresses(start: Start): RefObject<HTMLDivElement | null> {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const left: string[] = [...STARTS[start]];
    const press = (): void => {
      const button = left[0] === undefined ? null : box.current?.querySelector<HTMLButtonElement>(left[0]);
      if (!button) return;
      left.shift();
      button.click();
    };
    const observer = new MutationObserver(press);
    if (box.current !== null) observer.observe(box.current, { subtree: true, childList: true, attributes: true });
    press();
    return () => observer.disconnect();
  }, [start]);
  return box;
}

interface BoardStoryProps {
  widgets: string[];
  readOnly: boolean;
  layout: unknown;
  owner: string;
  saved: unknown;
  start: Start;
  reads: 'answer' | 'wait' | 'fail';
  saves: 'work' | 'fail';
}

/** The title row of the shell around the board, which takes the buttons of the board. */
function BoardPage({ widgets, readOnly, layout, owner, start }: BoardStoryProps): ReactNode {
  const { slot, setTarget } = usePageActionsSlot();
  const box = usePresses(start);
  const offered = useMemo(() => widgetsOf(widgets), [widgets]);
  return (
    <div ref={box} className="lw-console-stack">
      <SectionHead
        level={1}
        title="Dashboard"
        actions={<div ref={setTarget} className="lw-console-page-actions" />}
        classes={{ title: 'lw-console-title' }}
        className="lw-console-title-row"
      />
      <PageActionsContext.Provider value={slot}>
        <WidgetBoard widgets={offered} readOnly={readOnly} layout={layout} {...(owner === '' ? {} : { owner })} />
      </PageActionsContext.Provider>
    </div>
  );
}

function boardAnswer({ saved, reads, saves }: BoardStoryProps): StoryAnswer {
  return ({ method, path }) => {
    if (path !== `/preferences/${DASHBOARD_LAYOUT_KEY}`) return undefined;
    if (method === 'GET' && reads === 'wait') return new Promise<never>(() => undefined);
    if (method === 'GET' ? reads === 'fail' : saves === 'fail') throw new Error('The server did not answer.');
    return { key: DASHBOARD_LAYOUT_KEY, value: saved };
  };
}

function WidgetBoardStory(props: BoardStoryProps): ReactNode {
  return (
    <StoryConsole key={JSON.stringify(props)} answer={boardAnswer(props)}>
      <PageStage>
        <BoardPage {...props} />
      </PageStage>
    </StoryConsole>
  );
}

interface DrawerStoryProps {
  open: boolean;
  widgets: string[];
  placed: Record<string, number>;
  full: boolean;
  isDefault: boolean;
  onAdd: (widget: string) => void;
  onRemove: (widget: string) => void;
  onReset: () => void;
  onDrag: (widget: string | null) => void;
  onClose: () => void;
}

function DrawerSample(props: DrawerStoryProps): ReactNode {
  const { open, show, close } = useOverlay(props);
  const [placed, setPlaced] = useState(props.placed);
  const move = (id: string, by: 1 | -1): void => setPlaced((was) => ({ ...was, [id]: (was[id] ?? 0) + by }));
  return (
    <>
      <Button variant="secondary" onClick={show}>
        Open drawer
      </Button>
      {open ? (
        <WidgetDrawer
          widgets={widgetsOf(props.widgets)}
          placed={new Map(Object.entries(placed))}
          full={props.full}
          isDefault={props.isDefault}
          onAdd={({ id }) => {
            move(id, 1);
            props.onAdd(id);
          }}
          onRemove={({ id }) => {
            move(id, -1);
            props.onRemove(id);
          }}
          onReset={props.onReset}
          onDrag={(widget) => props.onDrag(widget?.id ?? null)}
          onClose={close}
        />
      ) : null}
    </>
  );
}

function WidgetDrawerStory(props: DrawerStoryProps): ReactNode {
  return (
    <StoryConsole>
      <PageStage>
        <DrawerSample key={JSON.stringify(props.placed)} {...props} />
      </PageStage>
    </StoryConsole>
  );
}

interface EntityStoryProps {
  open: boolean;
  title: string;
  description: string;
  placed: string[];
  onAdd: (entity: string) => void;
  onClose: () => void;
}

function EntitySample(props: EntityStoryProps): ReactNode {
  const { open, show, close } = useOverlay(props);
  const widget: WidgetDef = {
    ...REVENUE_WIDGET,
    title: props.title,
    entity: { Picker: ProjectPicker, ...(props.description === '' ? {} : { description: props.description }) },
  };
  return (
    <>
      <Button variant="secondary" onClick={show}>
        Add project revenue
      </Button>
      {open ? (
        <EntityDialog
          widget={widget}
          placed={new Set(props.placed.map((project) => `${widget.id}#${project}`))}
          onAdd={(entity) => {
            props.onAdd(entity);
            close();
          }}
          onClose={close}
        />
      ) : null}
    </>
  );
}

function EntityDialogStory(props: EntityStoryProps): ReactNode {
  return (
    <StoryConsole>
      <PageStage>
        <EntitySample {...props} />
      </PageStage>
    </StoryConsole>
  );
}

const FROM = '@launchwrighthq/console/react/board';

export const widgetBoardStories: Story[] = [
  defineStory<unknown>({
    id: 'widget-board',
    group: 'Dashboard',
    component: WidgetBoard,
    render: WidgetBoardStory,
    from: FROM,
    layout: 'fill',
    about:
      'The dashboard of an operator on four, two or one columns by its width. In edit mode a widget moves by its grip and sizes by its corner, also with the keyboard, and the drawer adds and removes widgets. Each change saves in a preference of the operator.',
    controls: {
      widgets: multi(WIDGET_IDS, WIDGET_IDS, { type: 'WidgetDef[]', about: 'The widgets of the board. This story finds each widget by its id. The drawer offers the two that the default board does not show.' }),
      readOnly: boolean(false, { about: 'Draws the board with no grip, menu, corner or drawer, and saves nothing.' }),
      layout: json(null, { type: 'unknown', about: 'With readOnly: the saved layout to draw. A null draws the default board.' }),
      owner: text('', { about: 'With readOnly: the name of the operator whose board this is.' }),
      saved: json(null, { type: 'DashboardLayout | null', about: 'Of the sample: the layout that the server holds for this operator. A null gives the default board.' }),
      start: select(Object.keys(STARTS), 'view', { about: 'Of the sample: presses "Edit layout" on load, and for the drawer "Add a widget" too.' }),
      reads: select(['answer', 'wait', 'fail'], 'answer', { about: 'Of the sample: how the read of the saved layout ends.' }),
      saves: select(['work', 'fail'], 'work', { about: 'Of the sample: how the save after a change ends.' }),
    },
    presets: {
      'edit mode': { start: 'edit' },
      'open drawer': { start: 'drawer' },
      'own layout': { saved: OWN_LAYOUT },
      'read only': { readOnly: true, layout: OWN_LAYOUT, owner: 'Robin Lane' },
      empty: { saved: { items: [], removed: DEFAULT_IDS } },
      loading: { reads: 'wait' },
      'failed read': { reads: 'fail' },
      'saves fail': { saves: 'fail', start: 'edit' },
    },
  }),
  defineStory<unknown>({
    id: 'widget-drawer',
    group: 'Dashboard',
    component: WidgetDrawer,
    render: WidgetDrawerStory,
    from: FROM,
    about: 'The list of the widgets that an operator can add, under their groups and with a search. It is not modal, so the board beside it stays live. A row adds its widget by its button or by a drag onto the board. Escape closes the drawer.',
    controls: {
      open: boolean(false, { about: 'Of the sample: starts the drawer open. The trigger button opens it too.' }),
      widgets: multi(WIDGET_IDS, WIDGET_IDS, { type: 'WidgetDef[]', about: 'The widgets of the list, in order. This story finds each widget by its id.' }),
      placed: json({ 'orders.count': 1, 'requests.open': 1 }, { type: 'ReadonlyMap<string, number>', about: 'How often each widget id is on the board. This story makes the map from the object, and an add or a remove changes it.' }),
      full: boolean(false, { about: 'The board holds its most widgets, 24. No row can add one.' }),
      isDefault: boolean(false, { about: 'The board is the default one, so Reset is off.' }),
      onAdd: action('onAdd', { about: 'Called with the widget of the row. The log shows its id.' }),
      onRemove: action('onRemove', { about: 'Called with the widget of the row. The log shows its id.' }),
      onReset: action('onReset', { about: 'Called on a press of Reset.' }),
      onDrag: action('onDrag', { about: 'Called with the widget when a drag of its row starts, and with null when it ends. The log shows its id.' }),
      onClose: action('onClose', { about: 'Called on Escape and on the close button.' }),
    },
    presets: {
      open: { open: true },
      'default board': { open: true, isDefault: true },
      full: { open: true, full: true },
      'entity widget twice': { open: true, placed: { 'projects.revenue': 2 } },
      'no widgets': { open: true, widgets: [] },
    },
  }),
  defineStory<unknown>({
    id: 'entity-dialog',
    group: 'Dashboard',
    component: EntityDialog,
    render: EntityDialogStory,
    from: FROM,
    about: 'Asks which project, client or site a widget shows, before the widget goes on the board. The widget gives the picker. An entity that has the widget already cannot be added again.',
    controls: {
      open: boolean(false, { about: 'Of the sample: starts the dialog open. The trigger button opens it too.' }),
      title: text('Project revenue', { about: 'Of the sample: the title of the widget, which is the heading.' }),
      description: text('Pick the project that this widget shows.', { about: 'Of the sample: the description in the entity of the widget. Empty: "Pick what this widget shows."' }),
      placed: multi(PROJECT_IDS, [], { type: 'ReadonlySet<string>', about: 'The entities that are on the board. This story makes the key of each one from the widget id and the project.' }),
      onAdd: action('onAdd', { about: 'Called with the id of the picked entity.' }),
      onClose: action('onClose', { about: 'Called on Cancel, on Escape and on a click on the backdrop.' }),
    },
    presets: {
      open: { open: true },
      'every project placed': { open: true, placed: PROJECT_IDS },
      'default description': { open: true, description: '' },
    },
  }),
];
