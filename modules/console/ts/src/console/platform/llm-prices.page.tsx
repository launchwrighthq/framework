import { type ReactNode, useState } from 'react';
import { z } from 'zod';
import { useConsole } from '../../react/services/context.tsx';
import { useWrite } from '../../react/services/data.mts';
import { EndpointGrid } from '../../react/services/endpoint-grid.tsx';
import { FormSheet } from '../../react/services/form-dialog.tsx';
import { FormSection } from '../../react/services/form-layout.tsx';
import { useZodForm } from '../../react/services/form.tsx';
import { StatePill, TimeCell } from '../../react/services/grid-cells.tsx';
import type { TypedField } from '../../react/services/json-editor.tsx';
import { consolePage } from '../../react/services/page.mts';
import { PageHeader } from '../../react/services/page-header.tsx';
import { ZodFields } from '../shared/zod-fields.tsx';

export const meta = consolePage({
  path: '/llm/prices',
  permission: 'llm.prices.read',
  scope: 'platform',
  nav: { group: 'platform', parent: 'llm', label: 'console.nav.llmPrices', icon: 'badge-percent', order: 20 },
});

// A local copy of the wire type `PriceView` of `@launchwrighthq/llm/console`.
interface PriceRow {
  driver: string;
  model: string;
  effectiveFrom: string;
  inputUsdPerMtok: number | null;
  outputUsdPerMtok: number | null;
  cacheReadUsdPerMtok: number | null;
  cacheWriteUsdPerMtok: number | null;
  usdPerImage: number | null;
  usdPerKchars: number | null;
  usdPerMinute: number | null;
  source: string;
  inForce: boolean;
}

const RATES = [
  ['inputUsdPerMtok', 'Input, USD per million tokens'],
  ['outputUsdPerMtok', 'Output, USD per million tokens'],
  ['cacheReadUsdPerMtok', 'Cache read, USD per million tokens'],
  ['cacheWriteUsdPerMtok', 'Cache write, USD per million tokens'],
  ['usdPerImage', 'USD per image'],
  ['usdPerKchars', 'USD per 1,000 characters (text-to-speech)'],
  ['usdPerMinute', 'USD per minute of audio (speech-to-text)'],
] as const;
type RateKey = (typeof RATES)[number][0];

/** No value: no rate. Else a number of 0 or more. */
const rateField = z.number('Give a number of 0 or more, or leave it empty').min(0, 'Give a number of 0 or more, or leave it empty').nullable();

const SOURCE_MAX = 500;
const REASON_MAX = 500;

const priceSchema = z.object({
  driver: z.string().trim().min(1, 'Give the driver'),
  model: z.string().trim().min(1, 'Give the model, or * for every model of the driver'),
  effectiveFrom: z.string().trim(),
  ...(Object.fromEntries(RATES.map(([k]) => [k, rateField])) as Record<RateKey, typeof rateField>),
  source: z.string().trim().max(SOURCE_MAX),
  reason: z.string().trim().min(1, 'Give the reason for the change').max(REASON_MAX),
});
type PriceDraft = z.infer<typeof priceSchema>;

const EMPTY: PriceDraft = {
  driver: '',
  model: '',
  effectiveFrom: '',
  inputUsdPerMtok: null,
  outputUsdPerMtok: null,
  cacheReadUsdPerMtok: null,
  cacheWriteUsdPerMtok: null,
  usdPerImage: null,
  usdPerKchars: null,
  usdPerMinute: null,
  source: '',
  reason: '',
};

/** The body of `POST /llm/prices` from a checked draft. An empty time means now; the date field gives a UTC time with no zone. */
export function priceBody(parsed: PriceDraft): Record<string, unknown> {
  const { effectiveFrom, source, ...rest } = parsed;
  return { ...rest, ...(effectiveFrom === '' ? {} : { effectiveFrom: new Date(`${effectiveFrom}:00.000Z`).toISOString() }), ...(source === '' ? {} : { source }) };
}

const MODEL_FIELDS: readonly TypedField[] = [
  { key: 'driver', label: 'Driver', kind: 'text', hint: 'For example anthropic or openai.' },
  { key: 'model', label: 'Model', kind: 'text', info: 'A star (*) prices every model of the driver that has no row of its own.' },
  { key: 'effectiveFrom', label: 'In force from', kind: 'date', mode: 'datetime', hint: 'No date: from now.' },
];
const RATE_FIELDS: readonly TypedField[] = RATES.map(([key, label]) => ({ key, label, kind: 'number', min: 0, step: 0.001 }));
const CHANGE_FIELDS: readonly TypedField[] = [
  { key: 'source', label: 'Source', kind: 'text', max: SOURCE_MAX, hint: 'For example the pricing page of the provider.' },
  { key: 'reason', label: 'Reason', kind: 'text', max: REASON_MAX, info: 'The audit log keeps the reason with the change.' },
];

function NewPrice({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }): ReactNode {
  const { client } = useConsole();
  const form = useZodForm<PriceDraft>(priceSchema, EMPTY);
  const save = useWrite((d: PriceDraft) => client.post('/llm/prices', priceBody(d)), {
    onDone: () => {
      form.reset(EMPTY);
      onSaved();
    },
    toastErrors: !open,
    refusals: { 'llm.prices.global': 'The price table is shared by every tenant. Ask for llm.prices.write in a global role.' },
  });
  return (
    <FormSheet open={open} onClose={onClose} title="New rate" description="A new rate prices the calls from its time on. Older calls keep the cost they had." form={form} busy={save.busy} error={save.errorText} submitLabel="Add rate" onSubmit={(d) => save.run(d)}>
      <FormSection title="Model and start" columns={2}>
        <ZodFields form={form} fields={MODEL_FIELDS} />
      </FormSection>
      <FormSection title="Rates" info="Leave a rate empty when the model has no such price." columns={2}>
        <ZodFields form={form} fields={RATE_FIELDS} />
      </FormSection>
      <FormSection title="Change">
        <ZodFields form={form} fields={CHANGE_FIELDS} />
      </FormSection>
    </FormSheet>
  );
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 4 });

/** The price table `llm_prices`. `llm.prices.write` adds a rate with a reason; each write has an audit row. */
export default function LlmPrices(): ReactNode {
  const { can } = useConsole();
  const [version, setVersion] = useState(0);
  const [open, setOpen] = useState(false);
  const write = can('llm.prices.write');
  return (
    <>
      {write ? <PageHeader primary={{ label: 'New rate', onClick: () => setOpen(true) }} /> : null}
      <EndpointGrid<PriceRow>
        key={version}
        id="llm-prices"
        label="LLM prices"
        module="llm"
        path="/llm/prices"
        rowKey={(r) => `${r.driver}/${r.model}/${r.effectiveFrom}`}
        filters={[
          {
            key: 'current',
            label: 'Rows',
            type: 'chips',
            options: [
              { value: '', label: 'Every rate' },
              { value: 'true', label: 'In force now' },
            ],
          },
          { key: 'driver', label: 'Driver', type: 'text' },
          { key: 'model', label: 'Model', type: 'text' },
        ]}
        columns={[
          { key: 'driver', label: 'Driver', render: (r) => <code>{r.driver}</code> },
          { key: 'model', label: 'Model', render: (r) => <code>{r.model}</code> },
          { key: 'effectiveFrom', label: 'From', render: (r) => <TimeCell at={r.effectiveFrom} /> },
          ...RATES.map(([k, label], i) => ({ key: k, label, hidden: i >= 2, render: (r: PriceRow) => (r[k] === null ? '-' : usd.format(r[k])) })),
          { key: 'source', label: 'Source', hidden: true },
          { key: 'inForce', label: 'State', render: (r) => (r.inForce ? <StatePill tone="success">In force</StatePill> : <StatePill tone="neutral">Other</StatePill>) },
        ]}
      />
      {write ? (
        <NewPrice
          open={open}
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            setVersion((v) => v + 1);
          }}
        />
      ) : null}
    </>
  );
}
