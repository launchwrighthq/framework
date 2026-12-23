/** @jsxImportSource react */
// The dialog of a new link and of a link edit: name, kind (fixed after creation), the content
// target of the product with its position (or, for a landing link, the landing fields), the domain,
// the offer with its fields and limit, the goal prompt, the parameters and, for a saved link, its
// addresses. A new link of kind bot takes a live bot of the partner and opens that bot. Save is off
// while something is missing or wrong, and a line beside it says what.
import { useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Button, Dialog, Input, Select, ToggleGroup } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { LinkView } from '../../http/links.mts';
import { BOT_REFUSALS, useBots } from './bot-parts.tsx';
import { Addresses } from './link-addresses.tsx';
import { draftOf, linkBody, type LinkDraft, type LinkOptions, linkProblem } from './link-draft.mts';
import { OfferPick, ParamRows, PromptPick, TargetPick } from './link-fields.tsx';
import { LANDING_REFUSALS, type LandingCard, type LandingList } from './landing-data.tsx';
import { DomainPick, type DomainOption, domainValue, draftOfLanding, draftOfPlacement, LandingFields, placementBody, type PlacementDraft, placementProblem, usePlacement } from './landing-link.tsx';
import { usePartnerScope } from './scope.tsx';

export type { LinkOptions } from './link-draft.mts';
export const LINK_REFUSALS: Record<string, string> = {
  'partners.link.name': 'A link name has 1 to 40 characters.',
  'partners.link.cap': 'The partner has the most links it may have. Delete a link first.',
  'partners.link.history': 'Somebody used this link, so it stays. Delete it softly instead.',
  'partners.link.bot_default': 'A bot uses this link as its default link. Delete the bot first.',
  'partners.link.param_name': 'A parameter name has 1 to 32 letters, digits or _.',
  'partners.link.param_reserved': 'The link reads one of the names itself. Take another name.',
  'partners.link.param_source_ours': 'A parameter reads the name of another one.',
  'partners.link.param_source_custom': 'Only a parameter of the list can read another name.',
  'partners.link.param_duplicate': 'A parameter is read twice.',
  'partners.link.params_max': 'The link has too many parameters.',
  'partners.link.target': 'That item is not live.',
  'partners.link.offer_fields': 'The fields of the offer are wrong.',
  'partners.link.offer_target': 'This offer needs a link with a target.',
  'partners.link.offer_house': 'A house partner gives no offer.',
  'partners.link.goal_prompt_counter': 'That usage counter does not exist.',
  'partners.link.kind': 'This kind of link is off for this program.',
  'partners.domain.unusable': 'Pick a live domain of the product or one of your own.',
  ...LANDING_REFUSALS,
};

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
  const [d, setD] = useState<LinkDraft>(() => ({ ...draftOf(link), ...(link === undefined && landing !== undefined ? { kind: 'landing' as const } : {}) }));
  const [bot, setBot] = useState('');
  const set = (patch: Partial<LinkDraft>): void => setD((was) => ({ ...was, ...patch }));
  const parts = useLinkParts();
  const placement = usePlacementDraft(link, landing);
  const [domain, setDomain] = useState<string | undefined>(link === undefined ? 'auto' : undefined);
  const bots = useLiveBots(d.kind);
  const isLanding = d.kind === 'landing';
  const botLink = link === undefined && d.kind === 'bot';
  const body = (): Record<string, unknown> => ({ ...linkBody(d), ...(parts.domains !== null && domain !== undefined ? { domain: domainValue(domain) } : {}), ...(isLanding ? { landing: placementBody(placement.draft) } : {}) });
  const save = useWrite(
    async (): Promise<unknown> => {
      if (botLink) return client.post(scope.path(`/bots/${bot}/links`), { name: d.name.trim() });
      return link === undefined ? client.post<LinkView>(scope.path('/links'), body()) : client.request<LinkView>('PATCH', scope.path(`/links/${link.id}`), { body: { ...body(), kind: undefined } });
    },
    { done: link === undefined ? 'The link is made.' : 'The link is saved.', refusals: { ...LINK_REFUSALS, ...BOT_REFUSALS }, onDone },
  );
  const landingProblem = isLanding ? placementProblem(placement.draft) : null;
  const problem = linkProblem(d, options, { nameOnly: botLink }) ?? landingProblem ?? (botLink && bot === '' ? 'Pick a bot.' : null);
  return (
    <Dialog open onClose={onClose} title={link === undefined ? 'New tracking link' : `Edit ${link.name}`} className="lw-partners-wide-dialog">
      {link !== undefined ? <Input label="Code" value={`c${link.code}`} readOnly hint="It never changes." /> : null}
      <Input label="Name" maxLength={40} value={d.name} onChange={(e) => set({ name: e.currentTarget.value })} />
      <ToggleGroup label="Type" value={d.kind} onChange={(kind) => (link === undefined ? set({ kind: kind as LinkDraft['kind'] }) : undefined)} items={kindItems(link === undefined, bots !== null, parts.landings !== null)} />
      {botLink ? (
        <Select label="Bot" placeholder={bots?.length === 0 ? 'No live bot yet' : 'Pick a bot'} options={bots ?? []} value={bot} onChange={(e) => setBot(e.target.value)} />
      ) : (
        <>
          {isLanding ? (
            <LandingFields draft={placement.draft} onChange={placement.set} landings={parts.landings ?? []} placement={placement.saved?.placement ?? null} />
          ) : (
            <TargetPick options={options} value={d.target} onChange={(target) => set({ target })} />
          )}
          {parts.domains !== null ? <DomainPick value={domain ?? ''} options={parts.domains} onChange={setDomain} /> : null}
          <OfferPick options={options} value={d.offer} onChange={(offer) => set({ offer })} />
          <PromptPick options={options} value={d.goalPrompt} onChange={(goalPrompt) => set({ goalPrompt })} />
          <ParamRows rows={d.params} onChange={(params) => set({ params })} />
        </>
      )}
      {link !== undefined ? <Addresses link={{ kind: link.kind, faces: link.faces, params: d.params }} /> : null}
      <div className="lw-console-actions">
        {problem !== null ? <small className="lw-partners-muted">{problem}</small> : null}
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={() => void save.run()} disabled={save.busy || problem !== null}>
          {link === undefined ? 'Create link' : 'Save'}
        </Button>
      </div>
    </Dialog>
  );
}

