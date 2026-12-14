/** @jsxImportSource react */
// The landing builder of the Landings tab: the quotas, the stepper, one step at a time beside a
// preview of the page, Back and Next. The target step picks the item and the template and starts
// a generation; the later steps live in `builder-steps.tsx`. A run polls the build until it ends.
import { useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Alert, Button, Input, RadioGroup, Select, SectionHead, Stepper } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { LandingView } from '../../client/services/landing-view.tsx';
import type { LandingPageAnswer } from '../../client/services/landing-page.mts';
import type { BuilderStep } from '../../schema.mts';
import { CutsStep, liveRun, MomentsStep, PublishStep, type StepActions, type StepProps, VariantsStep, WordsStep } from './builder-steps.tsx';
import { type BuilderStatusView, type BuildView, GenerationsPill, LANDING_REFUSALS, QuotaPill, refusalText } from './landing-data.tsx';
import type { LinkOptions } from './link-dialog.tsx';
import { usePartnerScope } from './scope.tsx';

const STEP_LABELS: Record<BuilderStep, string> = { target: 'Target', moments: 'Moments', cuts: 'Cuts', words: 'Words', variants: 'Variants', publish: 'Publish' };
/** The poll of a build while a run works. */
const RUN_POLL_MS = 2_000;

const newKey = (): string => globalThis.crypto.randomUUID();

/** The page of the build in work, drawn from its words: the hero and the beats in the first language. */
export function previewOf(build: BuildView, title: string, locale: string, variant: string): LandingPageAnswer | null {
  const words = build.words[variant]?.locales[locale];
  if (words === undefined) return null;
  return {
    slug: null,
    landingId: build.landingId,
    variant,
    template: build.template,
    locale,
    gate: null,
    subject: { ...build.subject, title },
    blocks: [
      { kind: 'hero', title, hook: words.hook, description: null, image: null, clip: null },
      { kind: 'proof', items: words.beats.map((b) => ({ title: b.title, line: b.line, image: null, clip: null })), facts: {} },
    ],
    door: 'web',
    opensIn: 'same',
    cta: null,
    secondary: null,
    forward: [],
    offer: null,
    capture: null,
    preview: true,
  };
}

function Preview({ build, title, status }: { build: BuildView | null; title: string; status: BuilderStatusView }): ReactNode {
  const [variant, setVariant] = useState('a');
  const locale = status.locales[0] ?? 'en';
  const page = build === null ? null : previewOf(build, title, locale, variant);
  const variants = build === null || build.variants.length === 0 ? ['a'] : build.variants.map((v) => v.id);
  return (
    <aside className="lw-partners-builder-preview" aria-label="Page preview">
      <h3>Page preview</h3>
      {variants.length > 1 ? <Select label="Variant" options={variants.map((v) => ({ value: v, label: `Variant ${v.toUpperCase()}` }))} value={variant} onChange={(e) => setVariant(e.target.value)} /> : null}
      {page === null ? <p className="lw-partners-muted">{build === null ? 'Pick an item and a template first.' : 'The preview shows once the words are written.'}</p> : <LandingView page={page} onOpen={() => undefined} />}
    </aside>
  );
}

/** The first step: the item of the landing and its template. Next starts the generation. */
function TargetStep({ status, onMade }: { status: BuilderStatusView; onMade: (build: BuildView, title: string) => void }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const options = usePoll((signal) => client.get<LinkOptions>(scope.path('/links/options'), undefined, signal), null, { key: scope.path('') });
  const kinds = options.data?.targets ?? [];
  const [kind, setKind] = useState<string | null>(null);
  const picked = kind ?? kinds[0]?.name ?? '';
  const [q, setQ] = useState('');
  const found = usePoll((signal) => client.get<{ rows: Array<{ key: string; title: string; art: string | null }> }>(scope.path('/links/targets'), { kind: picked, q }, signal), null, { key: `${picked}:${q}`, skip: picked === '' });
  const [item, setItem] = useState('');
  const [template, setTemplate] = useState(status.templates[0]?.name ?? '');
  const title = found.data?.rows.find((r) => r.key === item)?.title ?? item;
  const make = useWrite(() => client.post<BuildView>(scope.path('/landings/builds'), { subject: { kind: picked, key: item }, template }), { done: false, refusals: LANDING_REFUSALS, onDone: (b) => onMade(b, title) });
  return (
    <>
      {kinds.length > 1 ? <Select label="Kind" options={kinds.map((k) => ({ value: k.name, label: k.label }))} value={picked} onChange={(e) => setKind(e.target.value)} /> : null}
      <Input label="Search" value={q} onChange={(e) => setQ(e.currentTarget.value)} />
      <RadioGroup legend={kinds.find((k) => k.name === picked)?.label ?? 'Item'} items={(found.data?.rows ?? []).map((r) => ({ value: r.key, label: r.title }))} value={item} onChange={setItem} />
      <RadioGroup legend="Template" items={status.templates.map((t) => ({ value: t.name, label: `${t.label}: ${t.steps.filter((s) => s !== 'target' && s !== 'publish').map((s) => STEP_LABELS[s]).join(', ')}` }))} value={template} onChange={setTemplate} />
      {make.error !== null ? <Alert tone="error">{refusalText(make.error)}</Alert> : null}
      <div className="lw-console-actions">
        <Button onClick={() => void make.run()} disabled={make.busy || item === '' || template === ''}>
          Next
        </Button>
      </div>
    </>
  );
}

/** The writes of a build: a change of the build and a new run. */
function useBuildActions(id: string, onBuild: (b: BuildView) => void, refresh: () => void): StepActions & { error: Error | null; publish: (visibility: string) => Promise<unknown> } {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const base = scope.path(`/landings/builds/${id}`);
  const patch = useWrite((body: Record<string, unknown>) => client.request<BuildView>('PATCH', base, { body }), { done: false, refusals: LANDING_REFUSALS, onDone: onBuild });
  const run = useWrite((kind: string, extra: Record<string, unknown>) => client.post(`${base}/runs`, { kind, key: newKey(), ...extra }), { done: false, refusals: LANDING_REFUSALS, onDone: refresh });
  const publish = useWrite((visibility: string) => client.post(`${base}/publish`, { visibility }), { done: 'The landing is published.', refusals: LANDING_REFUSALS });
  return {
    patch: (body) => void patch.run(body),
    run: (kind, extra = {}) => void run.run(kind, extra),
    busy: patch.busy || run.busy || publish.busy,
    error: patch.error ?? run.error ?? publish.error,
    publish: (visibility) => publish.run(visibility),
  };
}

function StepBody({ step, props, visibility, onVisibility }: { step: BuilderStep; props: StepProps; visibility: string; onVisibility: (v: string) => void }): ReactNode {
  if (step === 'moments') return <MomentsStep {...props} />;
  if (step === 'cuts') return <CutsStep {...props} />;
  if (step === 'words') return <WordsStep {...props} />;
  if (step === 'variants') return <VariantsStep {...props} />;
  return <PublishStep {...props} visibility={visibility} onVisibility={onVisibility} />;
}

/** One build after its target: the step of the build, Back, and Next or Publish. */
function BuildSteps({ id, title, status, onClose }: { id: string; title: string; status: BuilderStatusView; onClose: () => void }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const [working, setWorking] = useState(false);
  const read = usePoll((signal) => client.get<BuildView>(scope.path(`/landings/builds/${id}`), undefined, signal), working ? RUN_POLL_MS : null, { key: id });
  const b = read.data;
  if (b !== undefined && working !== (liveRun(b) !== undefined)) setWorking(liveRun(b) !== undefined);
  const act = useBuildActions(id, (next) => read.amend(() => next), read.refresh);
  const [visibility, setVisibility] = useState('private');
  if (b === undefined) return read.error !== null ? <Alert tone="error">{read.error.message}</Alert> : null;
  const at = b.steps.indexOf(b.step);
  const go = (to: BuilderStep | undefined): void => (to === undefined || to === 'target' ? onClose() : act.patch({ step: to }));
  const publish = async (): Promise<void> => {
    if ((await act.publish(visibility)) !== undefined) onClose();
  };
  return (
    <>
      <BuilderHead status={status} title={title} build={b} />
      <Stepper label="Builder steps" steps={b.steps.map((s) => STEP_LABELS[s])} current={at} />
      <div className="lw-partners-builder">
        <div className="lw-partners-stack" style={{ gap: 12 }}>
          <StepBody step={b.step} props={{ build: b, status, act }} visibility={visibility} onVisibility={setVisibility} />
          {act.error !== null ? <Alert tone="error">{refusalText(act.error)}</Alert> : null}
        </div>
        <Preview build={b} title={title} status={status} />
      </div>
      <div className="lw-console-actions lw-partners-dialog-actions">
        <Button variant="ghost" onClick={() => go(b.steps[at - 1])}>
          Back
        </Button>
        {b.step === 'publish' ? (
          <Button onClick={() => void publish()} disabled={act.busy || b.gaps.length > 0}>
            Publish
          </Button>
        ) : (
          <Button onClick={() => go(b.steps[at + 1])} disabled={act.busy}>
            Next
          </Button>
        )}
      </div>
    </>
  );
}

function BuilderHead({ status, title, build }: { status: BuilderStatusView; title: string; build: BuildView | null }): ReactNode {
  return (
    <SectionHead
      level={2}
      title="New landing"
      description={build === null ? 'Pick what the landing is about.' : `${title}, generation ${build.generation}`}
      status={
        <span className="lw-partners-chips">
          <GenerationsPill status={status} />
          {build !== null ? <QuotaPill label="Runs" used={build.runsUsed} total={build.runsCap} hint="Model and cut runs of this generation. A failed run uses none." /> : null}
        </span>
      }
    />
  );
}

export interface LandingBuilderProps {
  status: BuilderStatusView;
  /** The build to continue, or null for a new landing. */
  buildId: string | null;
  title?: string;
  onClose: () => void;
}

/** The builder of one generation. */
export function LandingBuilder({ status, buildId, title = '', onClose }: LandingBuilderProps): ReactNode {
  const [made, setMade] = useState<{ id: string; title: string } | null>(buildId === null ? null : { id: buildId, title });
  if (made !== null) return <BuildSteps id={made.id} title={made.title} status={status} onClose={onClose} />;
  return (
    <section className="lw-partners-stack" style={{ gap: 12 }} aria-label="Landing builder">
      <BuilderHead status={status} title="" build={null} />
      <Stepper label="Builder steps" steps={(status.templates[0]?.steps ?? ['target', 'publish']).map((s) => STEP_LABELS[s])} current={0} />
      <div className="lw-partners-builder">
        <div className="lw-partners-stack" style={{ gap: 12 }}>
          <TargetStep status={status} onMade={(b, t) => setMade({ id: b.id, title: t })} />
        </div>
        <Preview build={null} title="" status={status} />
      </div>
      <Button variant="ghost" onClick={onClose}>
        Back to the gallery
      </Button>
    </section>
  );
}
