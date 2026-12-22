// The row menu of a DataGrid: an end column with a kebab button that opens the kit Menu. Its header
// text is for screen readers only. An item may be `danger` and may ask for confirmation first.
import { Menu, type MenuEntry } from '@launchwrighthq/ui/react';
import { type ReactNode, useContext, useRef, useState } from 'react';
import { errorText } from './client.mts';
import { type ConfirmRequest, useConfirm } from './confirm.tsx';
import { ConsoleContext } from './context.tsx';
import type { Translate } from './i18n.mts';
import './css/row-menu.css';

export interface RowAction {
  /** A stable id, for the item key and `data-action`. */
  id: string;
  /** A label or an i18n key. */
  label: string;
  /** What the item does, as a second line under its label. */
  tip?: string;
  /** A destructive action: the item shows in the danger colour, under a line. */
  danger?: boolean;
  disabled?: boolean;
  /** Why the operator cannot run the item. The item keeps the focus, shows the reason in a tooltip and runs nothing. */
  unavailable?: string;
  /** The action runs already, for example from another button of the page. It holds every item of the row. */
  busy?: boolean;
  /** Asks first. A cancel runs nothing. */
  confirm?: ConfirmRequest;
  /** Runs the action. A failure shows an error toast. The items of the row wait until a promise settles. */
  run: () => Promise<void> | void;
}

/** The kebab glyph: three dots in a row, as the lucide `ellipsis` icon draws them. */
export function Kebab(): ReactNode {
  return (
    <svg className="lw-console-kebab" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
      <circle cx="5" cy="12" r="1.75" />
      <circle cx="12" cy="12" r="1.75" />
      <circle cx="19" cy="12" r="1.75" />
    </svg>
  );
}

/** The header of the row menu column. */
export function RowActionsHead({ t }: { t: Translate }): ReactNode {
  return (
    <th scope="col" className="lw-console-row-actions">
      <span className="lw-console-sr-only">{t('console.grid.actions')}</span>
    </th>
  );
}

/** The menu entries of a row: a line comes before the first danger item that follows another item. */
function menuEntries(actions: readonly RowAction[], t: Translate, busy: boolean, start: (action: RowAction) => void): MenuEntry[] {
  return actions.flatMap((action, i): MenuEntry[] => {
    const danger = action.danger === true;
    const item: MenuEntry = {
      id: action.id,
      label: (
        <span className={danger ? 'lw-console-menu-danger' : undefined} data-action={action.id}>
          {t(action.label)}
          {action.tip === undefined ? null : <span className="lw-console-menu-tip">{t(action.tip)}</span>}
        </span>
      ),
      ...(danger ? { tone: 'danger' as const } : {}),
      disabled: busy || action.disabled === true,
      ...(action.unavailable === undefined ? {} : { unavailable: t(action.unavailable) }),
      onSelect: () => start(action),
    };
    const parted = danger && i > 0 && actions[i - 1]?.danger !== true;
    return parted ? [{ kind: 'separator' }, item] : [item];
  });
}

/**
 * The row menu cell. A click in it does not open the row. A row with no action has an empty cell.
 * While an action of the row runs, the kebab is dimmed and no item runs.
 */
export function RowActionsCell({ actions, t }: { actions: readonly RowAction[]; t: Translate }): ReactNode {
  const ctx = useContext(ConsoleContext);
  const confirm = useConfirm();
  const [running, setRunning] = useState(false);
  const out = useRef(false);
  const busy = running || actions.some((action) => action.busy === true);
  const start = async (action: RowAction): Promise<void> => {
    if (action.confirm !== undefined && !(await confirm(action.confirm))) return;
    if (out.current) return;
    out.current = true;
    try {
      const work = action.run();
      if (work !== undefined) setRunning(true);
      await work;
    } catch (err) {
      ctx?.toasts.push({ message: t('console.write.failed', { message: errorText(err) }), tone: 'error' });
    } finally {
      out.current = false;
      setRunning(false);
    }
  };
  return (
    <td className="lw-console-row-actions" aria-busy={busy ? 'true' : undefined} onClick={(e) => e.stopPropagation()}>
      {actions.length === 0 ? null : (
        <Menu
          className="lw-console-row-menu"
          align="end"
          label={
            <>
              <Kebab />
              <span className="lw-console-sr-only">{t(busy ? 'console.grid.rowBusy' : 'console.grid.rowActions')}</span>
            </>
          }
          items={menuEntries(actions, t, busy, (action) => void start(action))}
        />
      )}
    </td>
  );
}
