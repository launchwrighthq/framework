/** @jsxImportSource react */
// The dialog of a new link and of a link edit: name, kind (fixed after creation), the content
// target of the product with its position (or, for a landing link, the landing fields), Open in
// Telegram, the domain, the offer with its fields and limit, the goal prompt, the parameters and,
// for a saved link, its addresses. A new link of kind bot takes a live bot of the partner and
// opens that bot.
import { useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Button, Checkbox, CopyButton, Dialog, Input, SearchableSelect, Select, Textarea, Toggle, ToggleGroup } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { LinkView } from '../../http/links.mts';
import { BOT_REFUSALS, useBots } from './bot-parts.tsx';
import { LANDING_REFUSALS, type LandingCard, type LandingList } from './landing-data.tsx';
import { DomainPick, type DomainOption, domainValue, draftOfLanding, draftOfPlacement, LandingFields, placementBody, type PlacementDraft, placementProblem, usePlacement } from './landing-link.tsx';
import { usePartnerScope } from './scope.tsx';
import { FieldGroup } from './field-group.tsx';

export interface LinkOptions {
  targets: Array<{ name: string; label: string; position: { label: string; max: number } | null }>;
  offers: Array<{ name: string; label: string; needsTarget: boolean }>;
  counters: Array<{ name: string; label: string }>;
  params: string[];
}

type Param = LinkView['params'][number];
type Prompt = NonNullable<LinkView['goalPrompt']>;
/** The offer that the dialog writes: the view of a link adds the users who took it. */
type Offer = Omit<NonNullable<LinkView['offer']>, 'taken'>;

export const LINK_REFUSALS: Record<string, string> = {
  'partners.link.name': 'A link name has 1 to 40 characters.',
  'partners.link.cap': 'The partner has the most links it may have. Delete a link first.',
  'partners.link.history': 'Somebody used this link, so it stays. Delete it softly instead.',
  'partners.link.param_name': 'A parameter name has 1 to 24 letters, digits or _.',
  'partners.link.param_reserved': 'ref and c are read by the link itself.',
  'partners.link.param_duplicate': 'A parameter is read twice.',
  'partners.link.params_max': 'The link has too many parameters.',
  'partners.link.target': 'That item is not live.',
  'partners.link.offer_fields': 'The fields of the offer are wrong.',
  'partners.link.offer_target': 'This offer needs a link with a target.',
  'partners.link.offer_house': 'A house partner gives no offer.',
  'partners.link.opens_telegram': 'Only a link with a target opens in Telegram.',
  'partners.link.goal_prompt_counter': 'That usage counter does not exist.',
  'partners.link.kind': 'This kind of link is off for this program.',
  'partners.domain.unusable': 'Pick a live domain of the product or one of your own.',
  ...LANDING_REFUSALS,
};

const FACES: Record<string, string> = { web: 'Web', app: 'Mini App', bot: 'Bot' };

/** The addresses of a saved link, each with copy. */
export function Addresses({ faces }: { faces: LinkView['faces'] }): ReactNode {
  if (faces.length === 0) return <p>No address yet: set the app address of the project.</p>;
  return (
    <ul className="lw-partners-faces" aria-label="Addresses">
      {faces.map((f) => (
        <li key={`${f.kind}:${f.url}`}>
          <span>{FACES[f.kind] ?? f.kind}</span>
          <code className="lw-partners-mono">{f.url}</code>
          <CopyButton text={f.url} label="Copy" />
        </li>
      ))}
    </ul>
  );
}

function TargetPick({ options, value, onChange }: { options: LinkOptions; value: LinkView['target']; onChange: (t: LinkView['target']) => void }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const kind = value?.kind ?? '';
  const target = options.targets.find((t) => t.name === kind);
  const found = usePoll((signal) => client.get<{ rows: Array<{ key: string; title: string }> }>(scope.path('/links/targets'), { kind, q: '' }, signal), null, { key: kind, skip: kind === '' });
  const kinds = [{ value: '', label: 'Main page' }, ...options.targets.map((t) => ({ value: t.name, label: t.label }))];
  return (
    <>
      <Select label="Opens" options={kinds} value={kind} onChange={(e) => onChange(e.target.value === '' ? null : { kind: e.target.value, key: '' })} />
      {target !== undefined ? (
        <SearchableSelect
          label={target.label}
          options={(found.data?.rows ?? []).map((r) => ({ value: r.key, label: r.title }))}
          value={value === null || value.key === '' ? null : value.key}
          onChange={(key) => onChange({ kind, key, ...(value?.position !== undefined ? { position: value.position } : {}) })}
        />
      ) : null}
      {target?.position != null ? (
        <Input
          label={`From, ${target.position.label.toLowerCase()}`}
          type="number"
          min={0}
          max={target.position.max}
          value={value?.position ?? ''}
          onChange={(e) => onChange({ kind, key: value?.key ?? '', ...(e.currentTarget.value === '' ? {} : { position: Number(e.currentTarget.value) }) })}
        />
      ) : null}
    </>
  );
}

function OfferPick({ options, value, onChange }: { options: LinkOptions; value: Offer | null; onChange: (o: Offer | null) => void }): ReactNode {
  const [fields, setFields] = useState(JSON.stringify(value?.fields ?? {}));
  const kinds = [{ value: '', label: 'No offer' }, ...options.offers.map((o) => ({ value: o.name, label: o.label }))];
  const set = (patch: Partial<Offer>): void => onChange({ kind: value?.kind ?? '', fields: value?.fields ?? {}, limit: value?.limit ?? null, ...patch });
  const parseFields = (text: string): void => {
    setFields(text);
    try {
      set({ fields: JSON.parse(text) as Record<string, unknown> });
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err;
    }
  };
  return (
    <>
      <Select label="Offer" options={kinds} value={value?.kind ?? ''} onChange={(e) => (e.target.value === '' ? onChange(null) : set({ kind: e.target.value }))} />
      {value !== null ? (
        <>
          <Textarea label="Offer fields" hint="The fields of the offer as JSON." rows={2} value={fields} onChange={(e) => parseFields(e.currentTarget.value)} />
          <Input
            label="Limit for this link"
            hint="Claims from this link at most. 0 means no limit."
            type="number"
            min={0}
            value={value.limit ?? 0}
            onChange={(e) => set({ limit: Number(e.currentTarget.value) > 0 ? Number(e.currentTarget.value) : null })}
          />
        </>
      ) : null}
    </>
  );
}

const ASKS = [
  { value: '', label: 'No prompt' },
  { value: 'pwa', label: 'Install the PWA' },
  { value: 'email', label: 'Add an email' },
  { value: 'telegram', label: 'Connect Telegram' },
];

function PromptPick({ options, value, onChange }: { options: LinkOptions; value: Prompt | null; onChange: (p: Prompt | null) => void }): ReactNode {
  const set = (patch: Partial<Prompt>): void => onChange({ ask: value?.ask ?? 'pwa', perDay: value?.perDay ?? 2, rank: value?.rank ?? 0, gate: value?.gate ?? null, ...patch });
  return (
    <FieldGroup className="lw-partners-fieldset" label="Goal prompt">
      <Select label="Ask the user to" options={ASKS} value={value?.ask ?? ''} onChange={(e) => (e.target.value === '' ? onChange(null) : set({ ask: e.target.value as Prompt['ask'] }))} />
      {value !== null ? (
        <>
          <Input label="Prompts per day" type="number" min={1} max={24} value={value.perDay} onChange={(e) => set({ perDay: Number(e.currentTarget.value) })} />
          <Input label="Rank" hint="Lower asks first." type="number" min={0} max={99} value={value.rank} onChange={(e) => set({ rank: Number(e.currentTarget.value) })} />
          <Select
            label="Gate on"
            options={[{ value: '', label: 'No gate' }, ...options.counters.map((c) => ({ value: c.name, label: c.label }))]}
            value={value.gate?.counter ?? ''}
            onChange={(e) => set({ gate: e.target.value === '' ? null : { counter: e.target.value, atLeast: value.gate?.atLeast ?? 1 } })}
          />
          {value.gate !== null ? (
            <Input label="Threshold" type="number" min={1} value={value.gate.atLeast} onChange={(e) => set({ gate: { counter: value.gate?.counter ?? '', atLeast: Number(e.currentTarget.value) } })} />
          ) : null}
        </>
      ) : null}
    </FieldGroup>
  );
}

function ParamRows({ rows, onChange }: { rows: Param[]; onChange: (rows: Param[]) => void }): ReactNode {
  const set = (i: number, patch: Partial<Param>): void => onChange(rows.map((r, at) => (at === i ? { ...r, ...patch } : r)));
  return (
    <FieldGroup className="lw-partners-fieldset" label="Parameters">
      {rows.map((r, i) => (
        <div className="lw-partners-param" key={i}>
          <Checkbox label={`Pass parameter ${i + 1}`} checked={r.enabled} onChange={(e) => set(i, { enabled: e.target.checked })} />
          <Input label={`Name of parameter ${i + 1}`} value={r.name} onChange={(e) => set(i, { name: e.currentTarget.value })} />
          <Input label={`Read parameter ${i + 1} from`} hint="Empty: the same name." value={r.from ?? ''} onChange={(e) => set(i, { from: e.currentTarget.value === '' ? undefined : e.currentTarget.value })} />
          <Checkbox label={`Parameter ${i + 1} required`} checked={r.required} onChange={(e) => set(i, { required: e.target.checked })} />
        </div>
      ))}
      <Button variant="ghost" size="sm" onClick={() => onChange([...rows, { name: '', enabled: true, required: false }])}>
        Add parameter
      </Button>
    </FieldGroup>
  );
}

interface Draft {
  name: string;
  kind: LinkView['kind'];
  target: LinkView['target'];
  opensTelegram: boolean;
  offer: Offer | null;
  goalPrompt: LinkView['goalPrompt'];
  params: Param[];
}

const draftOf = (link: LinkView | undefined): Draft => ({
  name: link?.name ?? '',
  kind: link?.kind ?? 'direct',
  target: link?.target ?? null,
  opensTelegram: link?.opensTelegram ?? false,
  offer: link === undefined || link.offer === null ? null : { kind: link.offer.kind, fields: link.offer.fields, limit: link.offer.limit },
  goalPrompt: link?.goalPrompt ?? null,
  params: link?.params ?? [{ name: 'click_id', enabled: true, required: false }],
});

/** The body that the server takes: the target only when an item is picked. */
const bodyOf = (d: Draft) => ({ ...d, target: d.target !== null && d.target.key !== '' ? d.target : null, opensTelegram: d.target !== null && d.opensTelegram });

export interface LinkDialogProps {
  options: LinkOptions;
  /** The link to edit, or undefined for a new link. */
  link?: LinkView;
  /** A new landing link that shows this landing. */
  landing?: LandingCard;
  onClose: () => void;
  onDone: () => void;
}

/** The live bots of the partner for a new bot link, or null while the bots switch is off. */
function useLiveBots(kind: LinkView['kind']): Array<{ value: string; label: string }> | null {
  const scope = usePartnerScope();
  const on = scope.hasFeature('bots');
  const bots = useBots({ skip: !on || kind !== 'bot' });
  if (!on) return null;
  return (bots.data?.rows ?? []).filter((b) => b.state === 'active').map((b) => ({ value: b.id, label: b.username === null ? b.name : `${b.name}, @${b.username}` }));
}

/** The kinds of a link: a new link may be direct, a landing link while the partner has landings, or a bot link with the bots switch on. */
function kindItems(isNew: boolean, bots: boolean, landings: boolean) {
  return [
    { value: 'direct', label: 'Direct', disabled: !isNew },
    { value: 'landing', label: 'Landing', disabled: !isNew || !landings },
    { value: 'bot', label: 'Bot', disabled: !isNew || !bots },
  ];
}

const showable = (c: LandingCard): boolean => (c.pill === 'live' || c.pill === 'public') && c.variants.length > 0;

/** The landings and the domains that a link may name. A part that is off answers 404 and shows nothing. */
function useLinkParts() {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const landings = usePoll((signal) => client.get<LandingList>(scope.path('/landings'), undefined, signal), null, { key: scope.path('') });
  const domains = usePoll((signal) => client.get<{ rows: DomainOption[] }>(scope.path('/domains/options'), undefined, signal), null, { key: scope.path('') });
  return { landings: landings.data === undefined ? null : landings.data.rows.filter(showable), domains: domains.data?.rows ?? null };
}

/** The placement of the dialog: the saved one of a landing link, else the draft of the picked landing. */
function usePlacementDraft(link: LinkView | undefined, landing: LandingCard | undefined): { draft: PlacementDraft; set: (d: PlacementDraft) => void; saved: ReturnType<typeof usePlacement>['data'] } {
  const saved = usePlacement(link?.kind === 'landing' ? link.id : undefined);
  const [draft, setDraft] = useState<PlacementDraft | null>(null);
  const from = saved.data?.placement;
  return { draft: draft ?? (from != null ? draftOfPlacement(from) : draftOfLanding(landing)), set: setDraft, saved: saved.data };
}

export function LinkDialog({ options, link, landing, onClose, onDone }: LinkDialogProps): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const [d, setD] = useState<Draft>(() => ({ ...draftOf(link), ...(link === undefined && landing !== undefined ? { kind: 'landing' as const } : {}) }));
  const [bot, setBot] = useState('');
  const set = (patch: Partial<Draft>): void => setD((was) => ({ ...was, ...patch }));
  const parts = useLinkParts();
  const placement = usePlacementDraft(link, landing);
  const [domain, setDomain] = useState<string | undefined>(link === undefined ? 'auto' : undefined);
  const bots = useLiveBots(d.kind);
  const isLanding = d.kind === 'landing';
  const botLink = link === undefined && d.kind === 'bot';
  const body = (): Record<string, unknown> => ({ ...bodyOf(d), ...(isLanding ? { target: null, opensTelegram: false } : {}), ...(parts.domains !== null && domain !== undefined ? { domain: domainValue(domain) } : {}) });
  const save = useWrite(
    async (): Promise<unknown> => {
      if (botLink) return client.post(scope.path(`/bots/${bot}/links`), { name: d.name.trim() });
      const saved = link === undefined ? await client.post<LinkView>(scope.path('/links'), body()) : await client.request<LinkView>('PATCH', scope.path(`/links/${link.id}`), { body: { ...body(), kind: undefined } });
      if (isLanding) await client.put(scope.path(`/links/${saved.id}/landing`), placementBody(placement.draft));
      return saved;
    },
    { done: link === undefined ? 'The link is made.' : 'The link is saved.', refusals: { ...LINK_REFUSALS, ...BOT_REFUSALS }, onDone },
  );
  const blocked = d.name.trim() === '' || (isLanding && placementProblem(placement.draft) !== null) || (botLink && bot === '');
  return (
    <Dialog open onClose={onClose} title={link === undefined ? 'New tracking link' : `Edit ${link.name}`} className="lw-partners-wide-dialog">
      {link !== undefined ? <Input label="Code" value={`c${link.code}`} readOnly hint="It never changes." /> : null}
      <Input label="Name" maxLength={40} value={d.name} onChange={(e) => set({ name: e.currentTarget.value })} />
      <ToggleGroup label="Type" value={d.kind} onChange={(kind) => (link === undefined ? set({ kind: kind as Draft['kind'] }) : undefined)} items={kindItems(link === undefined, bots !== null, parts.landings !== null)} />
      {botLink ? (
        <Select label="Bot" placeholder={bots?.length === 0 ? 'No live bot yet' : 'Pick a bot'} options={bots ?? []} value={bot} onChange={(e) => setBot(e.target.value)} />
      ) : (
        <>
          {isLanding ? (
            <LandingFields draft={placement.draft} onChange={placement.set} landings={parts.landings ?? []} placement={placement.saved?.placement ?? null} />
          ) : (
            <>
              <TargetPick options={options} value={d.target} onChange={(target) => set({ target })} />
              {d.target !== null ? <Toggle label="Open in Telegram if installed" checked={d.opensTelegram} onChange={(on) => set({ opensTelegram: on })} /> : null}
            </>
          )}
          {parts.domains !== null ? <DomainPick value={domain ?? ''} options={parts.domains} onChange={setDomain} /> : null}
          <OfferPick options={options} value={d.offer} onChange={(offer) => set({ offer })} />
          <PromptPick options={options} value={d.goalPrompt} onChange={(goalPrompt) => set({ goalPrompt })} />
          <ParamRows rows={d.params} onChange={(params) => set({ params })} />
        </>
      )}
      {link !== undefined ? <Addresses faces={link.faces} /> : null}
      <div className="lw-console-actions">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={() => void save.run()} disabled={save.busy || blocked}>
          {link === undefined ? 'Create link' : 'Save'}
        </Button>
      </div>
    </Dialog>
  );
}

