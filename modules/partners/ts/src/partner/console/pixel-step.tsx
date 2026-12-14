/** @jsxImportSource react */
// The pixel step of the integration wizard: the vendor ids, the write-only token, the warning of a
// test event code, the event map with one row per fact kind and goal (the vendor event and where it
// is sent), and the test send. The vendor events come from the server.
import { Alert, Input, Select, Toggle } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { type MapRow, PAGEVIEW, PIXEL_FORMS, type PixelKind, type PixelOptions, WHERE_OPTIONS, whereOf } from './pixel-options.mts';
import type { KindOption } from './postback-step.tsx';
import { TestSend } from './test-send.tsx';
import type { DraftChange, IntegrationDraft } from './wizard-steps.tsx';

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const isGoal = (key: string): boolean => key.startsWith('goal.');

function VendorCells({ type, options, row, label, onChange }: { type: PixelKind; options: PixelOptions; row: MapRow; label: string; onChange: (r: MapRow) => void }): ReactNode {
  if (!row.on) return <td colSpan={type === 'google' ? 4 : 2}>not sent</td>;
  const where = (
    <td>
      {row.key === PAGEVIEW ? (
        'App'
      ) : (
        <Select label={`Where ${label} is sent`} options={[...WHERE_OPTIONS]} value={whereOf(row)} onChange={(e) => onChange({ ...row, where: e.currentTarget.value as MapRow['where'] })} />
      )}
    </td>
  );
  if (type !== 'google') {
    const field = options.eventField;
    return (
      <>
        <td>
          <Select label={`${PIXEL_FORMS[type].vendor} of ${label}`} options={options.events.map((e) => ({ value: e, label: e }))} value={text(row[field])} onChange={(e) => onChange({ ...row, [field]: e.currentTarget.value })} />
        </td>
        {where}
      </>
    );
  }
  const ga = row.key === PAGEVIEW ? ['page_view'] : options.events.filter((e) => e !== 'page_view');
  const blank = (v: string): string | null => (v.trim() === '' ? null : v.trim());
  return (
    <>
      <td>{row.key === PAGEVIEW ? null : <Input label={`Action id of ${label}`} value={text(row.actionId)} onChange={(e) => onChange({ ...row, actionId: blank(e.currentTarget.value) })} />}</td>
      <td>{row.key === PAGEVIEW ? null : <Input label={`Label of ${label}`} value={text(row.label)} onChange={(e) => onChange({ ...row, label: blank(e.currentTarget.value) })} />}</td>
      <td>
        <Select label={`GA4 event of ${label}`} options={[{ value: '', label: 'No GA4 event' }, ...ga.map((e) => ({ value: e, label: e }))]} value={text(row.gaEvent)} onChange={(e) => onChange({ ...row, gaEvent: blank(e.currentTarget.value) })} />
      </td>
      {where}
    </>
  );
}

export interface PixelStepProps {
  type: PixelKind;
  options: PixelOptions;
  draft: IntegrationDraft;
  rows: readonly MapRow[];
  /** The fact kinds that the terms of the partner allow, goals left out. */
  allowed: readonly string[];
  /** True when the server holds a token for this integration. */
  credentialSet: boolean;
  integrationId: string | null;
  labels: ReadonlyMap<string, string>;
  onChange: DraftChange;
}

function EventMap({ type, options, rows, allowed, labels, onChange }: Pick<PixelStepProps, 'type' | 'options' | 'rows' | 'allowed' | 'labels'> & { onChange: (rows: MapRow[]) => void }): ReactNode {
  const labelOf = (key: string): string => (key === PAGEVIEW ? 'Page view' : isGoal(key) ? `Goal ${key.slice(5)}: ${labels.get(key) ?? key}` : (labels.get(key) ?? key));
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
          <th>Where</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const label = labelOf(row.key);
          const locked = !row.on && row.key !== PAGEVIEW && !isGoal(row.key) && !allowed.includes(row.key);
          const set = (next: MapRow): void => onChange(rows.map((r) => (r.key === row.key ? next : r)));
          return (
            <tr key={row.key}>
              <td>
                <Toggle label={`Send ${label}`} checked={row.on} disabled={locked} onChange={(on) => set({ ...row, on })} />
              </td>
              <td>{label}</td>
              <VendorCells type={type} options={options} row={row} label={label} onChange={set} />
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function PixelStep({ type, options, draft, rows, allowed, credentialSet, integrationId, labels, onChange }: PixelStepProps): ReactNode {
  const form = PIXEL_FORMS[type];
  const testCode = draft.ids.testCode ?? '';
  const kinds: KindOption[] = rows.filter((r) => r.on && r.key !== PAGEVIEW && whereOf(r) !== 'app').map((r) => ({ name: r.key, label: labels.get(r.key) ?? r.key }));
  const fromApp = rows.some((r) => r.on && whereOf(r) !== 'server');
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
      <EventMap type={type} options={options} rows={rows} allowed={allowed} labels={labels} onChange={(next) => onChange({ rows: next })} />
      {fromApp ? <Alert tone="info">A row of the app needs the browser pixel snippet in the app. The server sends only the rows of the server and of both.</Alert> : null}
      {integrationId !== null ? <TestSend integrationId={integrationId} kinds={kinds} /> : <p className="lw-partners-muted">The test send comes after the first save.</p>}
    </section>
  );
}
