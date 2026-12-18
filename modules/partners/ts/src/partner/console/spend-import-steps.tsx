/** @jsxImportSource react */
// The steps of the spend import: the drop zone, the column mapping with the network, and the
// review with the campaign and ad set pick, the currency, and each day in the file currency and in
// USD at the rate of its day.
import { Alert, Badge, Button, Checkbox, Input, Select } from '@launchwrighthq/ui/react';
import { type ReactNode, useRef } from 'react';
import { campaignDay, CURRENCY_OPTIONS, usd } from './campaign-money.mts';
import { IMPORT_ACCEPT, type ImportDay, REPORT_NETWORKS, type ReportNetwork, type ReportTable, SPEND_FIELDS, type SpendField, withField } from './spend-import/index.mts';
import type { SpendImport } from './spend-import-state.tsx';
import { FieldGroup } from './field-group.tsx';

export const NETWORK_LABELS: Record<ReportNetwork, string> = {
  meta: 'Meta',
  tiktok: 'TikTok',
  snapchat: 'Snapchat',
  google: 'Google Ads',
  exoclick: 'ExoClick',
  propellerads: 'PropellerAds',
  unknown: 'Other network',
};

const FIELD_LABELS: Record<SpendField, string> = { day: 'Day', spend: 'Spend', campaign: 'Campaign', adSet: 'Ad set', currency: 'Currency' };
const REQUIRED: ReadonlySet<SpendField> = new Set(['day', 'spend']);

const filesOf = (list: FileList | null | undefined): File[] => (list === null || list === undefined ? [] : [...list]);

/** One drop zone: drop, choose or paste a spreadsheet or up to 3 screenshots. */
export function UploadStep({ imp }: { imp: SpendImport }): ReactNode {
  const input = useRef<HTMLInputElement>(null);
  const refusal = imp.step.kind === 'upload' ? imp.step.refusal : null;
  return (
    <div className="lw-partners-import-upload">
      <div
        className="lw-partners-drop"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          imp.choose(filesOf(e.dataTransfer.files));
        }}
        onPaste={(e) => {
          const pasted = filesOf(e.clipboardData.files);
          if (pasted.length > 0) imp.choose(pasted);
        }}
      >
        <strong>Drop a file or paste a screenshot</strong>
        <Button variant="secondary" onClick={() => input.current?.click()}>
          Choose file
        </Button>
        <input ref={input} type="file" hidden multiple accept={IMPORT_ACCEPT} aria-label="Spend file" onChange={(e) => imp.choose(filesOf(e.currentTarget.files))} />
        <small>CSV, Excel or image, up to 10 MB</small>
      </div>
      <p className="lw-partners-muted">
        Supported:{' '}
        {REPORT_NETWORKS.map((n) => (
          <Badge key={n}>{NETWORK_LABELS[n]}</Badge>
        ))}
      </p>
      {refusal !== null ? <Alert tone="error">{refusal}</Alert> : null}
    </div>
  );
}

const firstValue = (table: ReportTable, column: number): string => table.rows.map((row) => row[column] ?? '').find((cell) => cell !== '') ?? '';

/** The network and each field the import reads, as a select of the columns of the file with each first value. */
export function MatchStep({ imp, table }: { imp: SpendImport; table: ReportTable }): ReactNode {
  const columns = table.headers.map((h, i) => ({ value: String(i), label: `${h} ${firstValue(table, i)}`.trim() }));
  return (
    <div className="lw-partners-import-grid">
      <Select
        label="Network"
        options={[...REPORT_NETWORKS, 'unknown' as const].map((n) => ({ value: n, label: NETWORK_LABELS[n] }))}
        value={imp.network}
        onChange={(e) => imp.setNetwork(e.currentTarget.value as ReportNetwork)}
      />
      <p className="lw-partners-muted">{imp.network === 'unknown' ? 'No network matches these columns.' : 'Found from the columns. Pick another when the guess is wrong.'}</p>
      {SPEND_FIELDS.map((field) => {
        const required = REQUIRED.has(field);
        const column = imp.mapping[field];
        return (
          <Select
            key={field}
            label={`${FIELD_LABELS[field]}${required ? ' *' : ''}`}
            options={[{ value: '', label: required ? 'Pick a column' : 'None' }, ...columns]}
            value={column === undefined ? '' : String(column)}
            onChange={(e) => imp.setMapping(withField(imp.mapping, field, e.currentTarget.value === '' ? null : Number(e.currentTarget.value)))}
          />
        );
      })}
    </div>
  );
}

/** The campaigns of the file and the ad sets of the picked ones; only their rows count. */
function NamePick({ imp }: { imp: SpendImport }): ReactNode {
  const { analysis, selection } = imp;
  if (analysis === null || analysis.mapping.campaign === undefined) return null;
  const flipCampaign = (name: string, on: boolean): void => {
    const campaigns = on ? [...selection.campaigns, name] : selection.campaigns.filter((c) => c !== name);
    const adSets = Object.fromEntries(campaigns.map((c) => [c, selection.adSets[c] ?? [...(analysis.campaigns.find((x) => x.name === c)?.adSets ?? [])]]));
    imp.setSelection({ campaigns, adSets });
  };
  const flipAdSet = (campaign: string, adSet: string, on: boolean): void => {
    const now = selection.adSets[campaign] ?? [];
    imp.setSelection({ ...selection, adSets: { ...selection.adSets, [campaign]: on ? [...now, adSet] : now.filter((a) => a !== adSet) } });
  };
  const picked = analysis.campaigns.filter((c) => selection.campaigns.includes(c.name) && c.adSets.length > 0);
  return (
    <>
      <FieldGroup className="lw-partners-fieldset lw-partners-pick" label="Campaigns">
        {analysis.campaigns.map((c) => (
          <Checkbox key={c.name} label={c.name === '' ? 'No campaign name' : c.name} checked={selection.campaigns.includes(c.name)} onChange={(e) => flipCampaign(c.name, e.currentTarget.checked)} />
        ))}
      </FieldGroup>
      {picked.length > 0 ? (
        <FieldGroup className="lw-partners-fieldset lw-partners-pick" label="Ad sets">
          {picked.flatMap((c) =>
            c.adSets.map((a) => <Checkbox key={`${c.name}:${a}`} label={a} checked={(selection.adSets[c.name] ?? []).includes(a)} onChange={(e) => flipAdSet(c.name, a, e.currentTarget.checked)} />),
          )}
        </FieldGroup>
      ) : null}
    </>
  );
}

/** The currency of the file, or a pick when the file names several or a word that is no code. */
function CurrencyPick({ imp }: { imp: SpendImport }): ReactNode {
  const reading = imp.reading;
  if (reading === null) return null;
  const { detected } = reading;
  if (detected.currencies.length > 1) return <Alert tone="error">{`The rows name several currencies: ${detected.currencies.join(', ')}. Pick rows of one currency.`}</Alert>;
  const hint = detected.word !== null ? `The file names "${detected.word}". Pick its code.` : detected.source === null ? 'The file names no currency.' : 'Found in the file.';
  return (
    <div className="lw-partners-stack">
      <Select label="Currency" options={[{ value: '', label: 'Pick a currency' }, ...CURRENCY_OPTIONS]} value={reading.currency ?? ''} onChange={(e) => imp.setCurrency(e.currentTarget.value === '' ? null : e.currentTarget.value)} />
      <small>{hint}</small>
    </div>
  );
}

const STATE_LABELS: Record<ImportDay['state'], string | null> = { inside: null, before: 'Outside', after: 'Outside', future: 'Future' };

function DayRow({ imp, d, currency }: { imp: SpendImport; d: ImportDay; currency: string }): ReactNode {
  const group = imp.reading?.days.find((g) => g.day === d.day);
  const unread = group?.rows.filter((r) => r.unread) ?? [];
  const note = STATE_LABELS[d.state];
  return (
    <tr data-day={d.day}>
      <td>{d.ticked === null ? null : <Checkbox label={`Save ${campaignDay(d.day)}`} checked={d.ticked} onChange={(e) => imp.tick({ day: d.day, on: e.currentTarget.checked })} />}</td>
      <td>
        {campaignDay(d.day)} {note !== null ? <small>{note}</small> : null}
        {d.rateDay !== null && d.rateDay !== d.day ? <small>{` rate of ${campaignDay(d.rateDay)}`}</small> : null}
      </td>
      <td className="lw-partners-num">
        {unread.length === 0
          ? (d.amount ?? '-')
          : unread.map((r) => <Input key={r.index} label={`Spend of row ${r.row}, ${currency}`} value={r.text} onChange={(e) => imp.correct(r.index, e.currentTarget.value)} />)}
      </td>
      <td className="lw-partners-num">{d.refusal === 'no_rate' ? 'No rate' : d.refusal === 'too_large' ? 'Too large' : usd(d.usdMinor)}</td>
    </tr>
  );
}

/** The review: the pick, the currency and the day table, or the names of a report with no days. */
export function ReviewStep({ imp }: { imp: SpendImport }): ReactNode {
  const reading = imp.reading;
  if (reading === null) return null;
  const currency = reading.currency ?? '';
  return (
    <div className="lw-partners-import-review">
      <NamePick imp={imp} />
      <CurrencyPick imp={imp} />
      {imp.previewError !== null ? <Alert tone="error">{imp.previewError.message}</Alert> : null}
      {reading.noDays ? (
        <table className="lw-partners-table" aria-label="Spend by name">
          <thead>
            <tr>
              <th>Name</th>
              <th className="lw-partners-num">{currency}</th>
            </tr>
          </thead>
          <tbody>
            {reading.names.map((n) => (
              <tr key={n.name}>
                <td>{n.name}</td>
                <td className="lw-partners-num">{n.amount ?? '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <table className="lw-partners-table" aria-label="Spend days">
          <thead>
            <tr>
              <th aria-label="Save" />
              <th>Day</th>
              <th className="lw-partners-num">{currency}</th>
              <th className="lw-partners-num">USD</th>
            </tr>
          </thead>
          <tbody>
            {imp.days.map((d) => (
              <DayRow key={d.day} imp={imp} d={d} currency={currency} />
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
