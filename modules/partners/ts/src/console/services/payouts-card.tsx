/** @jsxImportSource react */
// The Payouts card of the Terms tab. The model (off, revenue share or CPA) shows only its own
// fields; CPA lists the goals with a price each. A field that cannot be read shows its error, and
// Save stays off until every field reads. A save takes a reason, which the terms history keeps.
import { DataGrid, type Poll, useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Alert, Button, Card, Input, Select, ToggleGroup } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { TermsCardView } from '../../http/terms.mts';
import { type Condition, conditionText, type GoalRow } from '../../partner/console/partner-goals.page.tsx';
import { draftOf, isPrice, PAYOUT_DAYS_MIN, readTerms, type Terms, type TermsDraft, type TermsErrors, WAIT_DAYS_MAX } from './terms-draft.mts';

const MODELS = [
  { value: 'off', label: 'Off' },
  { value: 'share', label: 'Revenue share' },
  { value: 'cpa', label: 'CPA' },
];

const RULES = [
  { value: 'each', label: 'Each goal' },
  { value: 'first', label: 'First goal only' },
  { value: 'highest', label: 'Highest goal' },
];

const REFUSALS: Record<string, string> = {
  'partners.terms.currency': 'The currency cannot change once the partner earned.',
  'partners.terms.invalid': 'The server refused a value. Nothing is saved.',
};

interface FieldsProps {
  d: TermsDraft;
  errors: TermsErrors;
  currency: string;
  locked: boolean;
  set: (patch: Partial<TermsDraft>) => void;
}

interface GoalsRead {
  goals: Poll<{ rows: GoalRow[] }>;
  live: readonly GoalRow[] | undefined;
  conditions: readonly Condition[];
}

/** Whether the partner may change a goal under the prices of the draft. */
function mayChange(g: GoalRow, price: string | undefined, currency: string): string {
  if (isPrice(price, currency)) return 'No, it has a price';
  return g.locked ? 'No, a user met it' : 'Yes';
}

function GoalPrices({ d, errors, currency, locked, set, goals, live, conditions }: FieldsProps & GoalsRead): ReactNode {
  return (
    <DataGrid<GoalRow>
      id="partner-goal-prices"
      label="Goal prices"
      plain
      rows={live}
      error={goals.error}
      onRetry={goals.refresh}
      rowKey={(g) => String(g.number)}
      emptyText="The partner has no goals yet."
      columns={[
        { key: 'number', label: 'Goal', width: 64 },
        {
          key: 'name',
          label: 'Condition',
          grow: true,
          render: (g) => (
            <span className="lw-partners-stack">
              <span>{g.name}</span>
              <small>{conditionText(g.condition, conditions)}</small>
            </span>
          ),
        },
        {
          key: 'price',
          label: `Price, ${currency}`,
          width: 200,
          render: (g) => (
            <Input
              label={<span className="lw-console-sr-only">{`Price of goal ${g.number}`}</span>}
              inputMode="decimal"
              placeholder="No price"
              value={d.prices[String(g.number)] ?? ''}
              disabled={locked}
              error={errors.prices[String(g.number)]}
              onChange={(e) => set({ prices: { ...d.prices, [String(g.number)]: e.currentTarget.value } })}
            />
          ),
        },
        { key: 'change', label: 'Partner may change it', width: 200, render: (g) => mayChange(g, d.prices[String(g.number)], currency) },
      ]}
    />
  );
}

function ModelFields(props: FieldsProps & GoalsRead): ReactNode {
  const { d, errors, currency, locked, set } = props;
  const minimum = (
    <Input label={`Minimum to request, ${currency}`} hint="Blank: the default of the project." inputMode="decimal" value={d.minimum} disabled={locked} error={errors.minimum} onChange={(e) => set({ minimum: e.currentTarget.value })} />
  );
  if (d.model === 'share') {
    return (
      <div className="lw-console-form">
        <Input label="Revenue share, %" hint="Of the amount after the payment fee, or of the price when the payment names no fee." type="number" min={0} max={100} step="0.01" value={d.share} disabled={locked} error={errors.share} onChange={(e) => set({ share: e.currentTarget.value })} />
        <Input
          label="Payout period, days"
          hint={`${PAYOUT_DAYS_MIN} or more, per payment.`}
          type="number"
          min={PAYOUT_DAYS_MIN}
          max={WAIT_DAYS_MAX}
          value={d.payoutDays}
          disabled={locked}
          error={errors.payoutDays}
          onChange={(e) => set({ payoutDays: e.currentTarget.value })}
        />
        {minimum}
      </div>
    );
  }
  if (d.model !== 'cpa') return null;
  return (
    <>
      <div className="lw-console-form">
        <Input label="CPA hold, days" hint="0: available at once." type="number" min={0} max={WAIT_DAYS_MAX} value={d.cpaHoldDays} disabled={locked} error={errors.cpaHoldDays} onChange={(e) => set({ cpaHoldDays: e.currentTarget.value })} />
        {minimum}
        <Select label="Payout rule" options={RULES} value={d.cpaRule} disabled={locked} onChange={(e) => set({ cpaRule: e.target.value })} />
      </div>
      <GoalPrices {...props} />
    </>
  );
}

export function PayoutsCard({ slug, value, onSaved }: { slug: string; value: Terms; onSaved: (card: TermsCardView) => void }): ReactNode {
  const { client, can } = useConsole();
  const base = `/partners/${encodeURIComponent(slug)}`;
  const goals = usePoll((signal) => client.get<{ rows: GoalRow[] }>(`${base}/goals`, undefined, signal), null, { key: slug });
  const conditions = usePoll((signal) => client.get<{ rows: Condition[] }>(`${base}/goals/conditions`, undefined, signal), null, { key: slug });
  const [draft, setDraft] = useState<TermsDraft | null>(null);
  const d = draft ?? draftOf(value);
  const set = (patch: Partial<TermsDraft>): void => setDraft((was) => ({ ...(was ?? d), ...patch }));
  const live = goals.data?.rows.filter((g) => !g.removed);
  const { errors, fault, body } = readTerms(d, value.currency, (live ?? []).map((g) => g.number));
  const save = useWrite(() => client.put<TermsCardView>(`${base}/terms`, body), {
    done: 'The terms are saved.',
    refusals: REFUSALS,
    onDone: (out) => {
      setDraft(null);
      goals.refresh();
      onSaved(out);
    },
  });
  const writer = can('partners.write');
  // A save replaces every goal price, so it waits for the list of the goals.
  const unread = d.model === 'cpa' && live === undefined;
  return (
    <Card title="Payouts" description={`Every sum is in ${value.currency}. The currency is fixed after the first ledger line.`}>
      <ToggleGroup label="Payout model" items={MODELS} value={d.model} onChange={(model) => set({ model })} />
      <ModelFields d={d} errors={errors} currency={value.currency} locked={!writer} set={set} goals={goals} live={live} conditions={conditions.data?.rows ?? []} />
      {fault !== null ? <Alert tone="error">{`${fault} Nothing is saved.`}</Alert> : null}
      {writer ? (
        <>
          <Input label="Reason for the change" maxLength={500} value={d.reason} onChange={(e) => set({ reason: e.currentTarget.value })} />
          <div className="lw-console-actions">
            <Button disabled={save.busy || draft === null || fault !== null || unread} onClick={() => void save.run()}>
              Save terms
            </Button>
          </div>
        </>
      ) : null}
    </Card>
  );
}
