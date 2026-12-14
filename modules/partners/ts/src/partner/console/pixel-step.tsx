/** @jsxImportSource react */
// The pixel step of the integration wizard: the vendor ids, the write-only token, the warning of a
// test event code, the event map with one row per fact kind and goal, and the test send.
import { Alert, Input, Select, Toggle } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { GA4_EVENTS, type MapRow, PAGEVIEW, PAYMENT_KINDS, PIXEL_FORMS, type PixelKind } from './pixel-options.mts';
import type { KindOption } from './postback-step.tsx';
import { usePartnerScope } from './scope.tsx';
import { TestSend } from './test-send.tsx';
import type { DraftChange, IntegrationDraft } from './wizard-steps.tsx';

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

function VendorCells({ type, row, label, onChange }: { type: PixelKind; row: MapRow; label: string; onChange: (r: MapRow) => void }): ReactNode {
  const form = PIXEL_FORMS[type];
  if (!row.on) return <td colSpan={type === 'google' ? 3 : 1}>not sent</td>;
  if (form.eventField !== undefined && form.events !== undefined) {
    const field = form.eventField;
    return (
      <td>
        <Select label={`${form.vendor} of ${label}`} options={form.events.map((e) => ({ value: e, label: e }))} value={text(row[field])} onChange={(e) => onChange({ ...row, [field]: e.currentTarget.value })} />
      </td>
    );
  }
  const ga = row.key === PAGEVIEW ? ['page_view'] : GA4_EVENTS.filter((e) => e !== 'page_view');
  const blank = (v: string): string | null => (v.trim() === '' ? null : v.trim());
  return (
    <>
      <td>{row.key === PAGEVIEW ? null : <Input label={`Action id of ${label}`} value={text(row.actionId)} onChange={(e) => onChange({ ...row, actionId: blank(e.currentTarget.value) })} />}</td>
      <td>{row.key === PAGEVIEW ? null : <Input label={`Label of ${label}`} value={text(row.label)} onChange={(e) => onChange({ ...row, label: blank(e.currentTarget.value) })} />}</td>
      <td>
        <Select label={`GA4 event of ${label}`} options={[{ value: '', label: 'No GA4 event' }, ...ga.map((e) => ({ value: e, label: e }))]} value={text(row.gaEvent)} onChange={(e) => onChange({ ...row, gaEvent: blank(e.currentTarget.value) })} />
      </td>
    </>
  );
}

export interface PixelStepProps {
  type: PixelKind;
  draft: IntegrationDraft;
  rows: readonly MapRow[];
  /** True when the server holds a token for this integration. */
  credentialSet: boolean;
  integrationId: string | null;
  labels: ReadonlyMap<string, string>;
  onChange: DraftChange;
}

function EventMap({ type, rows, labels, onChange }: { type: PixelKind; rows: readonly MapRow[]; labels: ReadonlyMap<string, string>; onChange: (rows: MapRow[]) => void }): ReactNode {
  const scope = usePartnerScope();
  const payments = scope.hasFeature('payments');
  const labelOf = (key: string): string => (key === PAGEVIEW ? 'Page view' : key.startsWith('goal.') ? `Goal ${key.slice(5)}: ${labels.get(key) ?? key}` : (labels.get(key) ?? key));
  const heads = type === 'google' ? ['Action id', 'Label', 'GA4 event'] : [PIXEL_FORMS[type].vendor];
  return (
    <table className="lw-partners-table lw-partners-event-map" aria-label="Events">
      <thead>
        <tr>
          <th>Send</th>
          <th>Our event</th>
          {heads.map((h) => (
            <th key={h}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const label = labelOf(row.key);
          const locked = !payments && PAYMENT_KINDS.includes(row.key) && !row.on;
          const set = (next: MapRow): void => onChange(rows.map((r) => (r.key === row.key ? next : r)));
          return (
            <tr key={row.key}>
              <td>
                <Toggle label={`Send ${label}`} checked={row.on} disabled={locked} onChange={(on) => set({ ...row, on })} />
              </td>
              <td>{label}</td>
              <VendorCells type={type} row={row} label={label} onChange={set} />
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function PixelStep({ type, draft, rows, credentialSet, integrationId, labels, onChange }: PixelStepProps): ReactNode {
  const form = PIXEL_FORMS[type];
  const testCode = draft.ids.testCode ?? '';
  const kinds: KindOption[] = rows.filter((r) => r.on && r.key !== PAGEVIEW).map((r) => ({ name: r.key, label: labels.get(r.key) ?? r.key }));
  return (
    <section className="lw-partners-pixel" aria-label={form.title}>
      <div className="lw-partners-ids">
        {form.ids.map((f) => (
          <Input key={f.key} label={f.label} placeholder={f.placeholder} value={draft.ids[f.key] ?? ''} onChange={(e) => onChange({ ids: { ...draft.ids, [f.key]: e.currentTarget.value.trim() } })} />
        ))}
        <Input
          label={form.credential}
          type="password"
          autoComplete="off"
          placeholder={credentialSet ? 'Set, hidden' : 'Paste it here'}
          hint={credentialSet ? 'Set, hidden. Type a new value to replace it.' : 'Write-only: it is never shown again.'}
          value={draft.credential ?? ''}
          onChange={(e) => onChange({ credential: e.currentTarget.value })}
        />
      </div>
      {testCode !== '' ? <Alert tone="warning">A test event code is set: every event goes to the test screen of the vendor and counts for no ad.</Alert> : null}
      <p className="lw-partners-muted">One row per event of the app and per goal of the integration. A row that is off sends nothing.</p>
      <EventMap type={type} rows={rows} labels={labels} onChange={(next) => onChange({ rows: next })} />
      {integrationId !== null ? <TestSend integrationId={integrationId} kinds={kinds} /> : <p className="lw-partners-muted">The test send comes after the first save.</p>}
    </section>
  );
}
