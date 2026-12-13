// The row menu of a DataGrid: an end column with a kebab button that opens the kit Menu. Its header
// text is for screen readers only. An item may be `danger` and may ask for confirmation first.
import { Menu } from '@launchwrighthq/ui/react';
import { type ReactNode, useContext } from 'react';
import { errorText } from './client.mts';
import { type ConfirmRequest, useConfirm } from './confirm.tsx';
import { ConsoleContext } from './context.tsx';
import type { Translate } from './i18n.mts';

export interface RowAction {
  /** A stable id, for the item key and `data-action`. */
  id: string;
  /** A label or an i18n key. */
  label: string;
  /** A destructive action: the item shows in the danger colour. */
  danger?: boolean;
  disabled?: boolean;
  /** Asks first. A cancel runs nothing. */
  confirm?: ConfirmRequest;
  /** Runs the action. A failure shows an error toast. */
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

/** The row menu cell. A click in it does not open the row. A row with no action has an empty cell. */
export function RowActionsCell({ actions, t }: { actions: readonly RowAction[]; t: Translate }): ReactNode {
  const ctx = useContext(ConsoleContext);
  const confirm = useConfirm();
  const start = async (action: RowAction): Promise<void> => {
    if (action.confirm !== undefined && !(await confirm(action.confirm))) return;
    try {
      await action.run();
    } catch (err) {
      ctx?.toasts.push({ message: t('console.write.failed', { message: errorText(err) }), tone: 'error' });
    }
  };
  return (
    <td className="lw-console-row-actions" onClick={(e) => e.stopPropagation()}>
      {actions.length === 0 ? null : (
        <Menu
          className="lw-console-row-menu"
          label={
            <>
              <Kebab />
              <span className="lw-console-sr-only">{t('console.grid.rowActions')}</span>
            </>
          }
          items={actions.map((action) => ({
            id: action.id,
            label: (
              <span className={action.danger ? 'lw-console-menu-danger' : undefined} data-action={action.id}>
                {t(action.label)}
              </span>
            ),
            disabled: action.disabled === true,
            onSelect: () => void start(action),
          }))}
        />
      )}
    </td>
  );
}
