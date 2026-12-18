/** @jsxImportSource react */
// The dialog of a new campaign and of a campaign edit, in the form layout: the details (name, links
// as removable chips), the days (start, end or live, the "no lead on these days" warning), the spend
// (spread evenly over a budget, or per day) in a currency of the fx list with its rate and the USD
// total, Import, and the footer with Archive after a confirm.
import { ChipPicker, ConsoleApiError, DateField, FormField, FormLayout, FormSection, useConfirm, useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Alert, Badge, Button, Dialog, Input, SearchableSelect, Toggle, useKitClass } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { z } from '@launchwrighthq/kernel';
import type { CampaignWire, previewSchema } from '../../http/campaigns-schema.mts';
import type { LinkView } from '../../http/links.mts';
import { type CampaignDraft, CAMPAIGN_NAME_MAX, draftDays, draftOf, endBeforeStart, previewBody, withImport, writeBody } from './campaign-draft.mts';
import { campaignDay, CURRENCY_OPTIONS, rateText, typedMinor, typedMoney, usd, usdPerUnit } from './campaign-money.mts';
import { useToday } from './campaign-parts.tsx';
import { usePartnerScope } from './scope.tsx';
import type { SpendImportResult } from './spend-import/index.mts';
import { SpendImportDialog } from './spend-import-dialog.tsx';

type PreviewWire = z.infer<typeof previewSchema>;

export const CAMPAIGN_REFUSALS: Record<string, string> = {
  'partners.campaign.name': 'A campaign name has 1 to 60 characters.',
  'partners.campaign.days': 'Check the start and the end.',
  'partners.campaign.spend': 'A spend day has a bad sum.',
  'partners.campaign.currency': 'That currency has no exchange rate.',
  'partners.campaign.no_rate': 'No exchange rate exists on or before some of these days.',
  'partners.campaign.archived': 'An archived campaign changes no more.',
  'partners.campaign.imported': 'The network feeds the spend of this campaign.',
  'partners.campaign.links': 'Pick links of this partner.',
};

/** Saves an import into a stored campaign: per day through the spend route, a total as its even figure. */
export function useImportSave(onDone: (c: CampaignWire) => void): (c: CampaignWire, result: SpendImportResult) => Promise<boolean> {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const write = useWrite(
    (c: CampaignWire, result: SpendImportResult) =>
      result.kind === 'daily'
        ? client.put<CampaignWire>(scope.path(`/campaigns/${c.id}/spend`), { currency: result.days[0]?.currency ?? c.currency, days: result.days.map((d) => ({ day: d.day, amountMinor: d.amountMinor, currency: d.currency })) })
        : client.request<CampaignWire>('PATCH', scope.path(`/campaigns/${c.id}`), {
            body: { name: c.name, linkIds: c.links.map((l) => l.id), startsOn: c.startsOn, endsOn: c.endsOn, currency: result.currency, split: 'even', amountMinor: result.amountMinor },
          }),
    { done: 'The spend is saved.', refusals: CAMPAIGN_REFUSALS, onDone },
  );
  return async (c, result) => (await write.run(c, result)) !== undefined;
}

/** The links of the campaign as chips that remove, and a pick of the other live links. */
function LinkPick({ links, held, value, onChange, error }: { links: readonly LinkView[]; held: CampaignWire['links']; value: string[]; onChange: (ids: string[]) => void; error: string | null }): ReactNode {
  const names = new Map<string, string>([...held.map((l) => [l.id, `c${l.code} ${l.name}`] as const), ...links.map((l) => [l.id, `c${l.code} ${l.name}`] as const)]);
  const free = links.filter((l) => l.archivedAt === null && !value.includes(l.id));
  return (
    <div className="lw-console-field lw-partners-field-group" role="group" aria-label="Links" data-wide="true">
      <span className="lw-console-field-head">Links</span>
      <span className="lw-partners-chips">
        {value.map((id) => (
          <Badge key={id}>
            {names.get(id) ?? id}
            <button type="button" className="lw-partners-chip-remove" aria-label={`Remove ${names.get(id) ?? id}`} onClick={() => onChange(value.filter((v) => v !== id))}>
              ×
            </button>
          </Badge>
        ))}
      </span>
      <SearchableSelect label="Add a link" options={free.map((l) => ({ value: l.id, label: `c${l.code} ${l.name}` }))} value={null} emptyText="No other live link." onChange={(id) => onChange([...value, id])} />
      {error !== null ? <p className="lw-console-form-error">{error}</p> : null}
    </div>
  );
}

/** The leads warning: the days hold no lead, and the days before them do. */
function LeadsWarning({ preview, onStart }: { preview: PreviewWire | undefined; onStart: (day: string) => void }): ReactNode {
  const before = preview?.leads?.before ?? null;
  if (preview?.leads == null || preview.leads.inDays !== 0 || before === null) return null;
  return (
    <Alert
      tone="warning"
      action={
        <Button variant="secondary" size="sm" onClick={() => onStart(before.firstDay)}>
          {`Start on ${campaignDay(before.firstDay)}`}
        </Button>
      }
    >
      {`No leads on these days yet. ${before.leads} leads came ${campaignDay(before.firstDay)} to ${campaignDay(before.lastDay)}.`}
    </Alert>
  );
}

/** Each day of a daily campaign, oldest first, with its sum. */
function DayInputs({ d, today, set }: { d: CampaignDraft; today: string; set: (patch: Partial<CampaignDraft>) => void }): ReactNode {
  const days = draftDays(d, today);
  if (days.length === 0) return <p className="lw-partners-muted">Pick the days first.</p>;
  return (
    <div className="lw-partners-day-inputs" role="group" aria-label="Spend per day">
      {days.map((day) => {
        const text = d.dayAmounts[day] ?? '';
        return (
          <Input
            key={day}
            label={`Spend on ${campaignDay(day)}, ${d.currency}`}
            inputMode="decimal"
            value={text}
            error={text.trim() !== '' && typedMinor(text, d.currency) === null ? 'Not a sum' : undefined}
            onChange={(e) => set({ dayAmounts: { ...d.dayAmounts, [day]: e.currentTarget.value } })}
          />
        );
      })}
    </div>
  );
}

/** Total spend in USD, the typed sum at the rate, and the share of each day of an even campaign. */
function TotalLine({ d, preview, stored }: { d: CampaignDraft; preview: PreviewWire | undefined; stored: number | null }): ReactNode {
  const converted = preview?.days.find((x) => x.rate !== null);
  const typed = preview === undefined ? null : preview.days.reduce((n, x) => n + BigInt(x.amountMinor), 0n);
  const untyped = d.split === 'daily' && stored !== null && Object.values(d.dayAmounts).every((t) => t.trim() === '');
  const total = untyped ? stored : (preview?.usdTotalMinor ?? null);
  const days = preview?.days.length ?? 0;
  return (
    <div className="lw-partners-total" aria-label="Total spend">
      <strong>Total spend</strong>
      <strong>{preview !== undefined && preview.noRate.length > 0 ? 'No rate' : usd(total)}</strong>
      {untyped ? <small>The stored days stay. A day you fill replaces them all.</small> : null}
      {!untyped && converted !== undefined && converted.rate !== null && d.currency !== 'USD' && typed !== null ? (
        <small>{`${typedMoney(String(typed), d.currency)} at ${rateText(d.currency, usdPerUnit(converted.rate, converted.rateQuoted))}`}</small>
      ) : null}
      {d.split === 'even' && total !== null && days > 0 ? <small>{`${usd(Math.round(total / days))} a day, ${days} days`}</small> : null}
    </div>
  );
}

function SpendFields({ d, today, set, onImport }: { d: CampaignDraft; today: string; set: (patch: Partial<CampaignDraft>) => void; onImport: (() => void) | null }): ReactNode {
  return (
    <FormSection
      title="Spend"
      info="The spend sits beside the leads and the money of the links, in USD at the rate of each day."
      columns={2}
      {...(onImport === null
        ? {}
        : {
            actions: (
              <Button variant="ghost" size="sm" onClick={onImport}>
                Import
              </Button>
            ),
          })}
    >
      <div className="lw-console-field" data-wide="true">
        <span className="lw-console-field-head">Split</span>
        <ChipPicker
          label="Split"
          options={[
            { value: 'even', label: 'Spread evenly' },
            { value: 'daily', label: 'Per day' },
          ]}
          value={d.split}
          onChange={(split) => set({ split: split === 'daily' ? 'daily' : 'even' })}
        />
      </div>
      {d.split === 'even' ? (
        <Input label={d.live ? 'Spent so far' : 'Budget'} inputMode="decimal" value={d.amount} error={d.amount.trim() !== '' && typedMinor(d.amount, d.currency) === null ? 'Not a sum' : undefined} onChange={(e) => set({ amount: e.currentTarget.value })} />
      ) : null}
      <SearchableSelect label="Currency" options={CURRENCY_OPTIONS} value={d.currency} onChange={(currency) => set({ currency })} />
      {d.split === 'daily' ? (
        <div className="lw-console-field" data-wide="true">
          <DayInputs d={d} today={today} set={set} />
        </div>
      ) : null}
    </FormSection>
  );
}

export interface CampaignDialogProps {
  /** The campaign to edit, or null for a new one. */
  campaign: CampaignWire | null;
  links: readonly LinkView[];
  onClose: () => void;
  /** A write is done: the campaign after it. */
  onDone: (c: CampaignWire) => void;
}

/** The preview of the draft: USD at the rate of each day and the leads of its links. */
function useDraftPreview(d: CampaignDraft, today: string): PreviewWire | undefined {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const body = previewBody(d, today);
  const key = body === null ? null : JSON.stringify(body);
  const read = usePoll(async (signal) => ({ key, answer: await client.request<PreviewWire>('POST', scope.path('/campaigns/preview'), { body, signal }) }), null, { key, skip: key === null });
  return read.data !== undefined && read.data.key === key ? read.data.answer : undefined;
}

export function CampaignDialog({ campaign, links, onClose, onDone }: CampaignDialogProps): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const confirm = useConfirm();
  const today = useToday();
  const inputClass = useKitClass('input');
  const [d, setD] = useState<CampaignDraft>(() => draftOf(campaign, today));
  const [importing, setImporting] = useState(false);
  const set = (patch: Partial<CampaignDraft>): void => setD((was) => ({ ...was, ...patch }));
  const preview = useDraftPreview(d, today);
  const body = writeBody(d, today);
  const save = useWrite(() => (campaign === null ? client.post<CampaignWire>(scope.path('/campaigns'), body) : client.request<CampaignWire>('PATCH', scope.path(`/campaigns/${campaign.id}`), { body })), {
    done: campaign === null ? 'The campaign is made.' : 'The campaign is saved.',
    refusals: CAMPAIGN_REFUSALS,
    onDone,
  });
  const archive = useWrite(() => client.post<CampaignWire>(scope.path(`/campaigns/${campaign?.id ?? ''}/archive`)), { done: 'The campaign is archived.', refusals: CAMPAIGN_REFUSALS, onDone });
  const saveImport = useImportSave(onDone);
  const overlap = save.error instanceof ConsoleApiError && save.error.code === 'partners.campaign.overlap' ? save.error.message : null;
  const askArchive = async (): Promise<void> => {
    if (await confirm({ title: `Archive ${campaign?.name ?? ''}?`, body: 'Archive is final. The campaign leaves the list, keeps its figures and can no longer be edited.', confirmLabel: 'Archive', danger: true })) await archive.run();
  };
  if (importing) {
    const target = { id: campaign?.id ?? null, name: d.name, startsOn: d.startsOn, endsOn: d.live ? null : d.endsOn };
    const onSave = async (result: SpendImportResult): Promise<boolean> => {
      if (campaign === null) {
        setD((was) => withImport(was, result));
        return true;
      }
      return saveImport(campaign, result);
    };
    return <SpendImportDialog target={target} replaces={campaign?.spendMinor ?? null} onSave={onSave} onClose={() => setImporting(false)} />;
  }
  const editable = campaign === null || campaign.source !== 'imported';
  return (
    <Dialog open onClose={onClose} title={campaign === null ? 'New campaign' : 'Edit campaign'} className="lw-partners-wide-dialog lw-partners-form-dialog">
      <FormLayout
        footer={
          <>
            {campaign !== null ? (
              <Button variant="ghost" onClick={() => void askArchive()} disabled={archive.busy}>
                Archive
              </Button>
            ) : null}
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={() => void save.run()} disabled={save.busy || body === null}>
              {campaign === null ? 'Create' : 'Save'}
            </Button>
          </>
        }
      >
        <FormSection title="Details" info="The name shows in the list and in the reports. The links share the spend of the campaign.">
          <FormField label="Name" hint="1 to 60 characters." count={{ length: d.name.length, max: CAMPAIGN_NAME_MAX }}>
            {(control) => <input {...control} className={inputClass('field')} maxLength={CAMPAIGN_NAME_MAX} value={d.name} onChange={(e) => set({ name: e.currentTarget.value })} />}
          </FormField>
          <LinkPick links={links} held={campaign?.links ?? []} value={d.linkIds} onChange={(linkIds) => set({ linkIds })} error={overlap} />
        </FormSection>
        <FormSection title="Days" info="A live campaign runs until you give it an end." columns={2}>
          <DateField label="Start" value={d.startsOn} onChange={(startsOn) => set({ startsOn })} />
          <div className="lw-console-field">
            <Toggle label="Live" checked={d.live} onChange={(live) => set({ live })} />
            {d.live ? null : <DateField label="End" value={d.endsOn} onChange={(endsOn) => set({ endsOn })} />}
            {!d.live && endBeforeStart(d) ? (
              <p className="lw-console-field-error" role="alert">
                The end is before the start.
              </p>
            ) : null}
          </div>
          <div className="lw-console-field" data-wide="true">
            <LeadsWarning preview={preview} onStart={(startsOn) => set({ startsOn })} />
          </div>
        </FormSection>
        {editable ? <SpendFields d={d} today={today} set={set} onImport={draftDays(d, today).length > 0 ? () => setImporting(true) : null} /> : null}
        <TotalLine d={d} preview={preview} stored={campaign?.spendMinor ?? null} />
      </FormLayout>
    </Dialog>
  );
}
