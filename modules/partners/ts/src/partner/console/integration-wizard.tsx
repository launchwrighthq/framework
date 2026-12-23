/** @jsxImportSource react */
// The integration wizard in a side sheet: type, name and links, goals, then the postbacks or the
// pixel settings. A new integration opens on the type; an edit opens on its last step. A create
// is one request with the postbacks; an edit writes the integration, then each postback that changed.
import { type ConsoleClient, useConsole, useWrite } from '@launchwrighthq/console/react';
import { Button, Sheet, Stepper } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { useLinks } from './grid-filters.tsx';
import { INTEGRATION_REFUSALS, type IntegrationList, type IntegrationRow, TYPE_LABELS } from './integrations-data.tsx';
import { isPixelKind, type MapRow, mapRows } from './pixel-options.mts';
import { PixelStep } from './pixel-step.tsx';
import { draftOf, type KindOption, newPostback, postbackBody, type PostbackDraft, PostbackStep } from './postback-step.tsx';
import { usePartnerScope } from './scope.tsx';
import { GoalsStep, type IntegrationDraft, NameStep, TypeStep } from './wizard-steps.tsx';

const idsOf = (settings: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(Object.entries(settings).flatMap(([k, v]) => (k !== 'events' && typeof v === 'string' ? [[k, v]] : [])));

function draftFrom(i: IntegrationRow | undefined, canSendAll: boolean): IntegrationDraft {
  if (i === undefined) return { type: 'postbacks', name: '', allLinks: true, linkIds: [], goals: [], ids: {}, rows: null, credential: undefined, postbacks: [newPostback({ allEvents: canSendAll })] };
  const events = i.settings.events;
  return {
    type: i.type,
    name: i.name,
    allLinks: i.allLinks,
    linkIds: [...i.linkIds],
    goals: [...i.goals],
    ids: idsOf(i.settings),
    rows: Array.isArray(events) ? (events as MapRow[]) : null,
    credential: undefined,
    postbacks: i.postbacks.map(draftOf),
  };
}

const stepsOf = (type: IntegrationDraft['type']): string[] => ['Type', 'Name & links', 'Goals', ...(type === 'postbacks' ? ['Postback'] : isPixelKind(type) ? ['Pixel'] : [])];

/** The body of the integration write: the pixel ids with an empty value as null, and the map. */
function integrationBody(d: IntegrationDraft, rows: readonly MapRow[]): Record<string, unknown> {
  const settings = isPixelKind(d.type) ? { settings: { ...Object.fromEntries(Object.entries(d.ids).map(([k, v]) => [k, v === '' ? null : v])), events: rows } } : {};
  const credential = d.credential !== undefined && d.credential !== '' ? { credential: d.credential } : {};
  return { name: d.name.trim(), allLinks: d.allLinks, linkIds: d.allLinks ? [] : d.linkIds, goals: d.goals, ...settings, ...credential };
}

const changed = (d: PostbackDraft, saved: IntegrationRow['postbacks']): boolean => {
  const was = saved.find((p) => p.id === d.id);
  return was === undefined || JSON.stringify(postbackBody(d)) !== JSON.stringify(postbackBody(draftOf(was)));
};

/** Writes the integration and its postbacks. A create is one request, so a refused postback leaves nothing behind. Gives the signing secret of a new postbacks integration. */
async function persist(client: ConsoleClient, path: (p: string) => string, d: IntegrationDraft, rows: readonly MapRow[], saved: IntegrationRow | undefined): Promise<string | null> {
  const body = integrationBody(d, rows);
  if (saved === undefined) {
    const postbacks = d.type === 'postbacks' ? { postbacks: d.postbacks.map(postbackBody) } : {};
    return (await client.post<{ secret: string | null }>(path('/integrations'), { type: d.type, ...body, ...postbacks })).secret;
  }
  await client.request('PATCH', path(`/integrations/${saved.id}`), { body });
  if (d.type !== 'postbacks') return null;
  const kept = new Set(d.postbacks.flatMap((p) => (p.id === null ? [] : [p.id])));
  for (const p of saved.postbacks) if (!kept.has(p.id)) await client.request('DELETE', path(`/integrations/postbacks/${p.id}`));
  for (const p of d.postbacks) {
    if (p.id === null) await client.post(path(`/integrations/${saved.id}/postbacks`), postbackBody(p));
    else if (changed(p, saved.postbacks)) await client.request('PATCH', path(`/integrations/postbacks/${p.id}`), { body: postbackBody(p) });
  }
  return null;
}

function stepReady(d: IntegrationDraft, step: number): boolean {
  if (step === 1) return d.name.trim() !== '' && (d.allLinks || d.linkIds.length > 0);
  if (step === 3 && d.type === 'postbacks') return d.postbacks.length > 0 && d.postbacks.every((p) => p.url.trim() !== '' && (p.allEvents || p.events.length > 0));
  return true;
}

export interface IntegrationWizardProps {
  integration?: IntegrationRow;
  /** The answer of `GET /integrations`: the postback fields, the fact kinds, the goals and the pixel options. */
  options: IntegrationList;
  onClose: () => void;
  /** After a save: the signing secret of a new postbacks integration, else null. */
  onDone: (secret: string | null) => void;
}

export function IntegrationWizard({ integration, options, onClose, onDone }: IntegrationWizardProps): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  // All events include the payments, so a writer who may not see them picks the events one by one.
  const canSendAll = scope.canRead('payments.read');
  const [draft, setDraft] = useState(() => draftFrom(integration, canSendAll));
  const steps = stepsOf(draft.type);
  const [step, setStep] = useState(integration === undefined ? 0 : steps.length - 1);
  const links = useLinks();
  const labels = new Map(options.kinds.map((k) => [k.name, k.label]));
  const kinds: KindOption[] = options.kinds.filter((k) => !k.name.startsWith('goal.') || draft.goals.includes(Number(k.name.slice(5)))).map((k) => ({ name: k.name, label: k.label }));
  const kindNames = options.kinds.map((k) => k.name).filter((k) => !k.startsWith('goal.'));
  const offered = kinds.filter((k) => canSendAll || k.name.startsWith('goal.') || options.allowed.includes(k.name) || draft.postbacks.some((p) => p.events.includes(k.name)));
  // A default row starts off for a kind that the terms or the writer do not allow.
  const withheld = (key: string): boolean => kindNames.includes(key) && !options.allowed.includes(key) && draft.rows?.some((r) => r.key === key) !== true;
  const rows = isPixelKind(draft.type) ? mapRows(options.pixel[draft.type], kindNames, draft.goals, draft.rows).map((r) => (withheld(r.key) ? { ...r, on: false } : r)) : [];
  const change = (patch: Partial<IntegrationDraft>): void => setDraft((d) => ({ ...d, ...patch }));
  const save = useWrite(() => persist(client, scope.path, draft, rows, integration), {
    done: integration === undefined ? 'The integration is added.' : 'The integration is saved.',
    refusals: INTEGRATION_REFUSALS,
    onDone,
  });
  const last = step === steps.length - 1;
  const body = (): ReactNode => {
    if (step === 0) return <TypeStep draft={draft} onChange={(p) => change({ ...p, postbacks: p.type === 'postbacks' ? [newPostback({ allEvents: canSendAll })] : [] })} />;
    if (step === 1) return <NameStep draft={draft} links={links} onChange={change} />;
    if (step === 2) return <GoalsStep draft={draft} goals={options.goals} onChange={change} />;
    if (draft.type === 'postbacks') return <PostbackStep integrationId={integration?.id ?? null} drafts={draft.postbacks} fields={options.fields} kinds={offered} canSendAll={canSendAll} onChange={(postbacks) => change({ postbacks })} />;
    if (isPixelKind(draft.type)) {
      return (
        <PixelStep
          type={draft.type}
          options={options.pixel[draft.type]}
          draft={draft}
          rows={rows}
          allowed={options.allowed}
          credentialSet={integration?.credentialSet ?? false}
          integrationId={integration?.id ?? null}
          labels={labels}
          onChange={change}
        />
      );
    }
    return null;
  };
  return (
    <Sheet open onClose={onClose} title={integration?.name ?? 'New integration'} description={TYPE_LABELS[draft.type]} className="lw-partners-wizard">
      <Stepper label="Steps" steps={steps} current={step} />
      <div className="lw-partners-wizard-body">{body()}</div>
      <div className="lw-console-actions lw-partners-wizard-actions">
        {step > (integration === undefined ? 0 : 1) ? (
          <Button variant="secondary" onClick={() => setStep(step - 1)}>
            Back
          </Button>
        ) : null}
        {last ? (
          <Button onClick={() => void save.run()} disabled={save.busy || !stepReady(draft, step) || !stepReady(draft, 1)}>
            {integration === undefined ? 'Create' : 'Save'}
          </Button>
        ) : (
          <Button onClick={() => setStep(step + 1)} disabled={!stepReady(draft, step)}>
            Next
          </Button>
        )}
      </div>
    </Sheet>
  );
}
