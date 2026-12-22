// The state of the dashboard board: the saved layout of the operator, each change 500 ms later on
// the server, and the Undo of a removal and of a reset. A read-only board and a board whose layout
// could not be read save nothing: a new range stays on the page.
import { useEffect, useMemo, useRef, useState } from 'react';
import { type BoardRef, insertItem, itemKey, MAX_WIDGETS } from './board-layout.mts';
import { type BoardView, readBoard, savedBoard, savedChoice, type SavedLayout, savedReset, type WidgetRegistry } from './board-saved.mts';
import { useConsole } from './context.tsx';
import { usePreference } from './preferences.mts';
import { type BoardItem, DASHBOARD_LAYOUT_KEY, isDashboardLayout, type WidgetChoice, type WidgetProps } from './widgets.tsx';

/** The wait after the last change before it is saved. */
export const SAVE_DELAY_MS = 500;
/** How long a removal and a reset offer Undo. */
export const UNDO_MS = 10_000;
const UNDO_TOAST = 'dashboard.undo';

export interface BoardStateOptions {
  widgets: WidgetRegistry;
  readOnly: boolean;
  /** The layout that a read-only board draws. Absent: the default board. */
  layout: unknown;
}

export interface BoardState extends Pick<BoardView, 'items' | 'isDefault' | 'choices'> {
  /** The saved layout is read, or there is none to read. */
  ready: boolean;
  /** The operator may change the places. */
  editable: boolean;
  /** The board holds its most widgets. */
  full: boolean;
  /** What the last read or save ended with. */
  failure: 'read' | 'save' | null;
  retry: () => void;
  change: (items: readonly BoardItem[]) => void;
  /** Places one more widget with `place`, once per key and never past the most widgets. False when it was not placed. */
  add: (ref: BoardRef, items: readonly BoardItem[]) => boolean;
  choose: (key: string, choice: WidgetProps) => void;
  remove: (item: BoardItem) => void;
  reset: () => void;
}

const choiceOf = ({ range, filters }: WidgetProps): WidgetChoice => ({
  ...(range === null ? {} : { range }),
  ...(Object.keys(filters).length === 0 ? {} : { filters: { ...filters } }),
});

export function useBoardState({ widgets, readOnly, layout }: BoardStateOptions): BoardState {
  const { t, toasts } = useConsole();
  const pref = usePreference(DASHBOARD_LAYOUT_KEY, isDashboardLayout, { delayMs: SAVE_DELAY_MS, failures: 'state', skip: readOnly });
  const [local, setLocal] = useState<Readonly<Record<string, WidgetChoice>>>({});
  const unread = pref.readError !== null;
  const given = isDashboardLayout(layout) ? layout : null;
  const saved: SavedLayout = readOnly ? given : pref.value;
  const view = useMemo(() => readBoard(saved, widgets), [saved, widgets]);
  const latest = useRef({ saved, view });
  useEffect(() => {
    latest.current = { saved, view };
  }, [saved, view]);
  const editable = !readOnly && pref.ready && !unread;

  useEffect(() => () => toasts.clear(UNDO_TOAST), [toasts]);
  const offerUndo = (message: string, undo: () => void): void => {
    toasts.push({ key: UNDO_TOAST, message, timeoutMs: UNDO_MS, action: { label: t('console.board.undo'), onClick: undo } });
  };
  const titleOf = (item: BoardItem): string => widgets.get(item.id)?.title ?? item.id;

  const putBack = (item: BoardItem, choice: WidgetChoice | undefined): void => {
    const { view: now } = latest.current;
    if (now.items.some((one) => itemKey(one) === itemKey(item))) return;
    if (now.items.length >= MAX_WIDGETS) {
      toasts.push({ message: t('console.board.full', { max: MAX_WIDGETS }), tone: 'warning' });
      return;
    }
    const choices = choice === undefined ? now.choices : { ...now.choices, [itemKey(item)]: choice };
    pref.save(savedBoard({ ...now, choices }, insertItem(now.items, item), widgets));
  };

  return {
    items: view.items,
    isDefault: view.isDefault,
    choices: editable ? view.choices : { ...view.choices, ...local },
    ready: pref.ready,
    editable,
    full: view.items.length >= MAX_WIDGETS,
    failure: unread ? 'read' : pref.saveError === null ? null : 'save',
    retry: pref.retry,
    change: (items) => {
      if (editable) pref.save(savedBoard(view, items, widgets));
    },
    add: (ref, items) => {
      const held = view.items.some((one) => itemKey(one) === itemKey(ref));
      if (!editable || held || view.items.length >= MAX_WIDGETS) return false;
      pref.save(savedBoard(view, items, widgets));
      return true;
    },
    choose: (key, choice) => {
      const next = choiceOf(choice);
      if (editable) pref.save(savedChoice(view, key, next, widgets));
      else if (pref.ready) setLocal((was) => ({ ...was, [key]: next }));
    },
    remove: (item) => {
      if (!editable) return;
      const key = itemKey(item);
      const after = savedBoard(
        view,
        view.items.filter((one) => itemKey(one) !== key),
        widgets,
      );
      pref.save(after);
      offerUndo(t('console.board.removed', { title: titleOf(item) }), () => (latest.current.saved === after ? pref.save(saved) : putBack(item, view.choices[key])));
    },
    reset: () => {
      if (!editable || view.isDefault) return;
      pref.save(savedReset(view));
      offerUndo(t('console.board.wasReset'), () => pref.save({ ...saved, widgets: { ...saved?.widgets, ...latest.current.view.choices } }));
    },
  };
}
