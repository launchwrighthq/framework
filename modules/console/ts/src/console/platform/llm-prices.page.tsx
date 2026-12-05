import { Badge, Card, Input } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { z } from 'zod';
import { useConsole } from '../../react/services/context.tsx';
import { useWrite } from '../../react/services/data.mts';
import { EndpointGrid } from '../../react/services/endpoint-grid.tsx';
import { Form, useZodForm } from '../../react/services/form.tsx';
import { consolePage } from '../../react/services/page.mts';

export const meta = consolePage({
  path: '/llm/prices',
  permission: 'llm.prices.read',
  scope: 'platform',
  nav: { group: 'operations', label: 'console.nav.llmPrices', icon: 'card', order: 31 },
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

/** An empty field: no rate. Else a number of 0 or more. */
const rateField = z
  .string()
  .trim()
  .transform((text, ctx) => {
    if (text === '') return null;
    const n = Number(text);
    if (!Number.isFinite(n) || n < 0) {
      ctx.addIssue({ code: 'custom', message: 'Give a number of 0 or more, or leave it empty' });
      return z.NEVER;
    }
    return n;
  });

const priceSchema = z.object({
  driver: z.string().trim().min(1, 'Give the driver'),
  model: z.string().trim().min(1, 'Give the model, or * for every model of the driver'),
  effectiveFrom: z.string().trim(),
  ...(Object.fromEntries(RATES.map(([k]) => [k, rateField])) as Record<RateKey, typeof rateField>),
  source: z.string().trim(),
  reason: z.string().trim().min(1, 'Give the reason for the change'),
});
type PriceDraft = Record<'driver' | 'model' | 'effectiveFrom' | 'source' | 'reason' | RateKey, string>;

const EMPTY: PriceDraft = {
  driver: '',
  model: '',
  effectiveFrom: '',
  inputUsdPerMtok: '',
  outputUsdPerMtok: '',
  cacheReadUsdPerMtok: '',
  cacheWriteUsdPerMtok: '',
  usdPerImage: '',
  usdPerKchars: '',
  usdPerMinute: '',
  source: '',
  reason: '',
};

/** The body of `POST /llm/prices` from a checked draft. An empty time means now. */
export function priceBody(parsed: z.output<typeof priceSchema>): Record<string, unknown> {
  const { effectiveFrom, source, ...rest } = parsed;
  return { ...rest, ...(effectiveFrom === '' ? {} : { effectiveFrom: new Date(effectiveFrom).toISOString() }), ...(source === '' ? {} : { source }) };
}

function NewPrice({ onSaved }: { onSaved: () => void }): ReactNode {
  const { client } = useConsole();
  const form = useZodForm<PriceDraft>(priceSchema as unknown as z.ZodType<PriceDraft>, EMPTY);
  const save = useWrite((d: PriceDraft) => client.post('/llm/prices', priceBody(d as unknown as z.output<typeof priceSchema>)), {
    onDone: () => {
      form.reset(EMPTY);
      onSaved();
    },
    refusals: { 'llm.prices.global': 'The price table is shared by every tenant. Ask for llm.prices.write in a global role.' },
  });
  const field = (k: keyof PriceDraft, label: string, type = 'text') => (
    <Input key={k} label={label} type={type} value={form.values[k]} error={form.errors[k]} onChange={(e) => form.set(k, e.target.value)} />
  );
  return (
    <Card title="New rate">
      <p>A new rate prices the calls from its time on. Older calls keep the cost they had.</p>
      <Form form={form} busy={save.busy} submitLabel="Add rate" onSubmit={(d) => save.run(d)}>
        {field('driver', 'Driver of the rate')}
        {field('model', 'Model of the rate (* for every model of the driver)')}
        {field('effectiveFrom', 'From (empty: now)', 'datetime-local')}
        {RATES.map(([k, label]) => field(k, label, 'number'))}
        {field('source', 'Source, for example the pricing page')}
        {field('reason', 'Reason')}
      </Form>
    </Card>
  );
}

const usd = (n: number | null): string => (n === null ? '' : String(n));

/** The price table `llm_prices`. `llm.prices.write` adds a rate with a reason; each write has an audit row. */
export default function LlmPrices(): ReactNode {
  const { can } = useConsole();
  const [version, setVersion] = useState(0);
  return (
    <>
      {can('llm.prices.write') ? <NewPrice onSaved={() => setVersion((v) => v + 1)} /> : null}
      <EndpointGrid<PriceRow>
        key={version}
        id="llm-prices"
        label="LLM prices"
        module="llm"
        path="/llm/prices"
        rowKey={(r) => `${r.driver}/${r.model}/${r.effectiveFrom}`}
        filters={[
          { key: 'driver', label: 'Driver', type: 'text' },
          { key: 'model', label: 'Model', type: 'text' },
          {
            key: 'current',
            label: 'Rows',
            type: 'select',
            options: [
              { value: 'true', label: 'In force now' },
              { value: 'false', label: 'Every rate' },
            ],
          },
        ]}
        columns={[
          { key: 'driver', label: 'Driver' },
          { key: 'model', label: 'Model' },
          { key: 'effectiveFrom', label: 'From' },
          ...RATES.map(([k, label]) => ({ key: k, label, render: (r: PriceRow) => usd(r[k]) })),
          { key: 'source', label: 'Source' },
          { key: 'inForce', label: 'State', render: (r) => (r.inForce ? <Badge tone="primary">in force</Badge> : <Badge>other</Badge>) },
        ]}
      />
    </>
  );
}
