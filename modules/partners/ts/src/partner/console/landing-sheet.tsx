/** @jsxImportSource react */
// The sheet of one landing, opened from its card: a preview of each variant, the generations with
// Continue, the visibility with "Ask to make public", the links that use it, the creatives zip,
// a new generation, Retire and "Use in a link".
import { useConfirm, useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Alert, Button, Select, Sheet } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { dayTime } from './figures.tsx';
import { type BuilderStatusView, type BuildRow, type BuildView, type LandingCard, LandingPillBadge, type LandingPreview, LANDING_REFUSALS, templateLabel } from './landing-data.tsx';
import { usePartnerScope } from './scope.tsx';

type LandingDetail = LandingCard & { previews: LandingPreview[] };

/** True when the viewer may publish, retire or build: the partner leaf, or the operator leaf `landings.write`. */
export function useLandingWrite(): boolean {
  const { can } = useConsole();
  const scope = usePartnerScope();
  return scope.operator ? can('landings.write') : scope.canWrite('landings.write');
}

function PreviewFrame({ card }: { card: LandingDetail }): ReactNode {
  const [picked, setPicked] = useState(0);
  const preview = card.previews[picked] ?? card.previews[0];
  if (preview === undefined) return <p className="lw-partners-muted">No page to preview yet.</p>;
  return (
    <div className="lw-partners-stack" style={{ gap: 8 }}>
      {card.previews.length > 1 ? (
        <Select label="Preview" options={card.previews.map((p, i) => ({ value: String(i), label: `Generation ${p.generation}, variant ${p.variant.toUpperCase()}` }))} value={String(picked)} onChange={(e) => setPicked(Number(e.target.value))} />
      ) : null}
      {preview.url === null ? (
        <p className="lw-partners-muted">Set the web address of the app to preview the page.</p>
      ) : (
        <>
          <iframe className="lw-partners-phone" title={`Preview of variant ${preview.variant.toUpperCase()}`} src={preview.url} />
          <a className="lw-partners-download" href={preview.url} target="_blank" rel="noreferrer">
            Open the preview
          </a>
        </>
      )}
    </div>
  );
}

function Generations({ card, builds, onContinue }: { card: LandingCard; builds: readonly BuildRow[]; onContinue: (id: string) => void }): ReactNode {
  const rows = builds.length > 0 ? builds : [...new Set([card.generation, card.liveGeneration].filter((g): g is number => g !== null))].map((g) => ({ id: '', generation: g, state: g === card.liveGeneration ? 'published' : 'draft', step: '', createdAt: '' }));
  return (
    <ul className="lw-partners-drawer-list" aria-label="Generations">
      {rows.map((b) => (
        <li key={`${b.generation}:${b.id}`}>
          <span>
            <strong>{`Generation ${b.generation}`}</strong>
            <small>
              {b.generation === card.liveGeneration ? 'Live on the links' : b.state === 'draft' ? `Draft${b.step !== '' ? `, step ${b.step}` : ''}` : 'Replaced'}
              {b.createdAt !== '' ? `, started ${dayTime(b.createdAt)}` : ''}
            </small>
          </span>
          {b.state === 'draft' && b.id !== '' ? (
            <Button variant="ghost" size="sm" onClick={() => onContinue(b.id)}>
              Continue
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function Visibility({ card, write, onAsk, busy }: { card: LandingCard; write: boolean; onAsk: () => void; busy: boolean }): ReactNode {
  if (card.owner !== 'own') return <p>{card.owner === 'house' ? 'A landing of the product, open to every partner.' : 'A public landing of another partner.'}</p>;
  if (card.pill === 'review') return <Alert tone="warning">{card.askedFor === 'public' ? 'Asked to be public. An operator reviews it.' : 'The new generation waits for an operator.'}</Alert>;
  return (
    <>
      {card.pill === 'rejected' || card.reason !== null ? <Alert tone="error" title="The operator refused the request.">{card.reason ?? 'No reason given.'}</Alert> : null}
      <p>{card.public ? 'Public: every partner may show it.' : 'Private: only your links use it.'}</p>
      {!card.public && card.pill === 'live' && write ? (
        <>
          <p className="lw-partners-muted">An operator reviews the request. Public shows it in the gallery of every partner; it stays private while the request waits.</p>
          <Button variant="secondary" onClick={onAsk} disabled={busy}>
            Ask to make public
          </Button>
        </>
      ) : null}
    </>
  );
}

export interface LandingSheetProps {
  id: string;
  status: BuilderStatusView | undefined;
  onClose: () => void;
  /** Opens the link dialog with this landing. */
  onUse: (card: LandingCard) => void;
  /** Opens the builder on a build. */
  onBuild: (buildId: string, title: string) => void;
  onChanged: () => void;
}

export function LandingSheet({ id, status, onClose, onUse, onBuild, onChanged }: LandingSheetProps): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const confirm = useConfirm();
  const write = useLandingWrite();
  const builder = status?.on === true && write && scope.hasFeature('landing-builder');
  const read = usePoll((signal) => client.get<LandingDetail>(scope.path(`/landings/${id}`), undefined, signal), null, { key: id });
  const builds = usePoll((signal) => client.get<{ rows: BuildRow[] }>(scope.path('/landings/builds'), undefined, signal), null, { key: scope.path(''), skip: !builder });
  const done = (): void => {
    read.refresh();
    onChanged();
  };
  const ask = useWrite(() => client.post(scope.path(`/landings/${id}/publish`), { public: true }), { done: 'The request is sent.', refusals: LANDING_REFUSALS, onDone: done });
  const retire = useWrite(() => client.post(scope.path(`/landings/${id}/retire`)), { done: 'The landing is retired.', refusals: LANDING_REFUSALS, onDone: () => {
      onChanged();
      onClose();
    },
  });
  const next = useWrite(() => client.post<BuildView>(scope.path('/landings/builds'), { landingId: id }), { done: false, refusals: LANDING_REFUSALS, onDone: (b) => onBuild(b.id, read.data?.subject.title ?? '') });
  const card = read.data;
  const mine = (builds.data?.rows ?? []).filter((b) => b.landingId === id).sort((x, y) => y.generation - x.generation);
  const askRetire = async (): Promise<void> => {
    if (card !== undefined && (await confirm({ title: `Retire ${card.subject.title}?`, body: 'No link can show it again.', confirmLabel: 'Retire', danger: true }))) await retire.run();
  };
  return (
    <Sheet open onClose={onClose} title={card?.subject.title ?? 'Landing'} description={card === undefined ? undefined : `${templateLabel(status, card.template)} template, landing ${card.id.slice(0, 8)}`}>
      {read.error !== null ? <Alert tone="error">{read.error.message}</Alert> : null}
      {card !== undefined ? (
        <>
          <LandingPillBadge card={card} />
          <PreviewFrame card={card} />
          <h3>Generations</h3>
          <Generations card={card} builds={mine} onContinue={(b) => onBuild(b, card.subject.title)} />
          <h3>Visibility</h3>
          <Visibility card={card} write={write} onAsk={() => void ask.run()} busy={ask.busy} />
          <h3>Used by</h3>
          {card.usedBy.length === 0 ? (
            <p className="lw-partners-muted">No link of yours shows it.</p>
          ) : (
            <ul className="lw-partners-drawer-list" aria-label="Used by">
              {card.usedBy.map((u) => (
                <li key={u.linkId}>{`c${u.code} ${u.name}`}</li>
              ))}
            </ul>
          )}
          <div className="lw-console-actions lw-partners-dialog-actions">
            <a className="lw-partners-download" href={scope.href(`/landings/${id}/creatives`)} download>
              Download creatives
            </a>
            {card.owner === 'own' && builder && !mine.some((b) => b.state === 'draft') ? (
              <Button variant="ghost" onClick={() => void next.run()} disabled={next.busy}>
                New generation
              </Button>
            ) : null}
            {card.owner === 'own' && write && card.pill !== 'retired' ? (
              <Button variant="ghost" onClick={() => void askRetire()} disabled={retire.busy || card.usedBy.length > 0} title={card.usedBy.length > 0 ? 'Links show this landing.' : undefined}>
                Retire
              </Button>
            ) : null}
            {(card.pill === 'live' || card.pill === 'public') && scope.canWrite('links.write') ? <Button onClick={() => onUse(card)}>Use in a link</Button> : null}
          </div>
        </>
      ) : null}
    </Sheet>
  );
}
