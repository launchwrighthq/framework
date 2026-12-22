// The bulk bar of the DataGrid, in its footer: the count of selected rows, one button per
// bulk action and a clear button. An action runs once with every selected row.
import { Button } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { type ConfirmRequest, useConfirm } from './confirm.tsx';
import { errorText } from './client.mts';
import type { ConsoleContextValue } from './context.tsx';
import { type RowSelection, selectionLabel } from './grid-selection.tsx';
import { type ConsoleIconName, Icon } from './icons.tsx';
import './css/grid.css';

export interface BulkAction<R> {
  /** A stable id, for the button test id. */
  id: string;
  /** A label or an i18n key. */
  label: string;
  /** An icon before the label. */
  icon?: ConsoleIconName;
  /** The leaf the action needs, or null (default) for every operator. */
  permission?: string | null;
  /** A destructive action gets the danger button. */
  danger?: boolean;
  /** Asks first. A cancel runs nothing. */
  confirm?: (rows: readonly R[]) => ConfirmRequest;
  /** Runs with the selected rows. On success the grid clears the selection and reads again. */
  run: (rows: readonly R[]) => Promise<void> | void;
}

export interface BulkBarProps<R> {
  actions: readonly BulkAction<R>[];
  selection: RowSelection<R>;
  ctx: Pick<ConsoleContextValue, 't' | 'toasts'>;
  /** Called after an action succeeds, for example a read of the page. */
  onDone: () => void;
}

/** The bulk bar. It renders nothing while no row is selected. */
export function BulkBar<R>({ actions, selection, ctx, onDone }: BulkBarProps<R>): ReactNode {
  const confirm = useConfirm();
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  if (selection.count === 0) return null;
  const { t, toasts } = ctx;
  const start = async (action: BulkAction<R>): Promise<void> => {
    const rows = selection.rows;
    if (action.confirm !== undefined && !(await confirm(action.confirm(rows)))) return;
    setBusy(action.id);
    setFailed(null);
    try {
      await action.run(rows);
      selection.clear();
      toasts.push({ message: selectionLabel(t, 'console.grid.bulkDone', { action: t(action.label), count: rows.length }), tone: 'success' });
      onDone();
    } catch (err) {
      setFailed(t('console.write.failed', { message: errorText(err) }));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="lw-console-grid-bulk" role="group" aria-label={selectionLabel(t, 'console.grid.selected', { count: selection.count })}>
      <span role="status">{selectionLabel(t, 'console.grid.selected', { count: selection.count })}</span>
      {actions.map((action) => (
        <Button
          key={action.id}
          size="sm"
          variant={action.danger ? 'danger' : 'ghost'}
          icon={action.icon === undefined ? undefined : <Icon name={action.icon} size={16} />}
          data-action={action.id}
          disabled={busy !== null}
          onClick={() => void start(action)}
        >
          {t(action.label)}
        </Button>
      ))}
      <Button size="sm" variant="ghost" disabled={busy !== null} onClick={selection.clear}>
        {selectionLabel(t, 'console.grid.clearSelection')}
      </Button>
      {failed === null ? null : <span role="alert">{failed}</span>}
    </div>
  );
}
