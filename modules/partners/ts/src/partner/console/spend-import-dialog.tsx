/** @jsxImportSource react */
// The Import spend dialog: a network export read in the browser, mapped, picked and converted by the
// spend preview. Nothing is written until Save, which hands the result to `onSave`.
import { Button, Dialog } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { usd } from './campaign-money.mts';
import type { SpendImportResult, SpendImportTarget } from './spend-import/index.mts';
import { type SpendImport, useSpendImport } from './spend-import-state.tsx';
import { MatchStep, NETWORK_LABELS, ReviewStep, UploadStep } from './spend-import-steps.tsx';

export interface SpendImportDialogProps {
  target: SpendImportTarget;
  /** The USD spend that the saved days replace, or null for a campaign that is not created yet. */
  replaces: number | null;
  /** Writes the result. A refusal stays on screen; a good write closes the dialog. */
  onSave: (result: SpendImportResult) => Promise<boolean>;
  onClose: () => void;
}

/** The file, its network and its rows, with the Columns button on the review. */
function FileLine({ imp }: { imp: SpendImport }): ReactNode {
  if (imp.table === null || (imp.step.kind !== 'match' && imp.step.kind !== 'review')) return null;
  const parts = [imp.fileName, NETWORK_LABELS[imp.network], `${imp.table.rows.length} rows`];
  if (imp.reading?.noDays === true) parts.push('no days');
  const unread = imp.analysis?.unreadRows.length ?? 0;
  if (unread > 0) parts.push(`${unread} rows without a day left out`);
  return (
    <div className="lw-partners-import-file">
      <span className="lw-partners-muted">{parts.join(', ')}</span>
      {imp.step.kind === 'review' ? (
        <Button variant="ghost" size="sm" onClick={imp.openMatch}>
          Columns
        </Button>
      ) : null}
    </div>
  );
}

/** The USD total of the ticked days and the spend it replaces. */
function Total({ imp, replaces }: { imp: SpendImport; replaces: number | null }): ReactNode {
  if (imp.step.kind !== 'review' || imp.reading === null) return null;
  const ticked = imp.days.filter((d) => d.ticked === true);
  const total = imp.reading.noDays ? (imp.answer?.days[0]?.usdMinor ?? null) : ticked.every((d) => d.usdMinor !== null) ? ticked.reduce((n, d) => n + (d.usdMinor ?? 0), 0) : null;
  const what = imp.reading.noDays ? 'One total, spread over the days of the campaign' : `${ticked.length} ${ticked.length === 1 ? 'day' : 'days'}`;
  return (
    <div className="lw-partners-total" aria-label="Total spend">
      <strong>Total spend</strong>
      <strong>{usd(total)}</strong>
      <small>{replaces === null ? what : `${what}, replaces ${usd(replaces)}`}</small>
    </div>
  );
}

function saveLabel(imp: SpendImport): string {
  if (imp.reading?.noDays === true) return 'Save';
  const n = imp.days.filter((d) => d.ticked === true).length;
  return `Save ${n} ${n === 1 ? 'day' : 'days'}`;
}

export function SpendImportDialog({ target, replaces, onSave, onClose }: SpendImportDialogProps): ReactNode {
  const imp = useSpendImport(target);
  const [saving, setSaving] = useState(false);
  const { step } = imp;
  const save = async (): Promise<void> => {
    if (imp.result === null) return;
    setSaving(true);
    imp.remember();
    const ok = await onSave(imp.result).finally(() => setSaving(false));
    if (ok) onClose();
  };
  return (
    <Dialog open onClose={onClose} title="Import spend" className="lw-partners-wide-dialog">
      <FileLine imp={imp} />
      {step.kind === 'upload' ? <UploadStep imp={imp} /> : null}
      {step.kind === 'reading' ? (
        <p role="status" className="lw-partners-muted">{`Reading the file, ${step.percent}%`}</p>
      ) : null}
      {step.kind === 'match' && imp.table !== null ? <MatchStep imp={imp} table={imp.table} /> : null}
      {step.kind === 'review' ? <ReviewStep imp={imp} /> : null}
      <Total imp={imp} replaces={replaces} />
      <div className="lw-console-actions">
        {step.kind === 'match' ? (
          <>
            <Button variant="ghost" onClick={imp.backFromMatch}>
              Back
            </Button>
            <Button onClick={imp.confirmMapping} disabled={imp.mapping.day === undefined || imp.mapping.spend === undefined}>
              Continue
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={step.kind === 'reading' ? imp.cancel : onClose}>
              {step.kind === 'upload' ? 'Back' : 'Cancel'}
            </Button>
            {step.kind === 'review' ? (
              <Button onClick={() => void save()} disabled={imp.result === null || saving}>
                {saveLabel(imp)}
              </Button>
            ) : null}
          </>
        )}
      </div>
    </Dialog>
  );
}
