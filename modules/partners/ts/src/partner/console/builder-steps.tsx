/** @jsxImportSource react */
// The middle steps of the landing builder: the moments that the model proposes, the cuts of the
// renderer, the words that the model writes, the variants, and the checks and visibility of the
// publish. Every step reads the build, and every choice is a write of the build or a new run.
import { Alert, Badge, Button, Card, Checkbox, Input, RadioGroup, Select, ToggleGroup, Tooltip } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { BuildMoment, BuildSelection, BuildVariant } from '../../schema.mts';
import type { BuilderStatusView, BuildView } from './landing-data.tsx';
import { usePartnerScope } from './scope.tsx';

/** What a step may do: write the build, start a run, and how many runs are left. */
export interface StepActions {
  patch: (body: Record<string, unknown>) => void;
  run: (kind: 'moments' | 'cut' | 'words' | 'translate', extra?: { face?: string; locales?: string[]; feedback?: string }) => void;
  busy: boolean;
}

export interface StepProps {
  build: BuildView;
  status: BuilderStatusView;
  act: StepActions;
}

const NUDGE_MAX = 3;
const VARIANTS_MAX = 4;
const EMPTY_SELECTION: BuildSelection = { kept: [], hero: null, beats: {}, nudges: {} };

/** `03:12`. */
export const clock = (s: number): string => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.max(0, s) % 60).padStart(2, '0')}`;
export const momentLabel = (m: BuildMoment, nudge = 0): string => `Part ${m.part}, ${clock(m.at + nudge)}`;
export const liveRun = (b: BuildView) => b.runs.find((r) => r.status === 'queued' || r.status === 'running');
export const runsLeft = (b: BuildView): number => Math.max(0, b.runsCap - b.runsUsed);
const lastRun = (b: BuildView, kind: string) => [...b.runs].reverse().find((r) => r.kind === kind);

/** A model control: off with a tooltip when the generation has no run left. */
function RunButton({ build, label, onRun, busy }: { build: BuildView; label: string; onRun: () => void; busy: boolean }): ReactNode {
  const spent = runsLeft(build) === 0;
  const working = liveRun(build) !== undefined;
  if (!spent) return <Button variant="secondary" onClick={onRun} disabled={busy || working}>{label}</Button>;
  return (
    <Tooltip content="This generation has used all its runs.">
      {(trigger) => (
        <Button {...trigger} variant="secondary" disabled>
          {label}
        </Button>
      )}
    </Tooltip>
  );
}

function RunState({ build, kind, working }: { build: BuildView; kind: string; working: string }): ReactNode {
  const run = lastRun(build, kind);
  if (run === undefined) return null;
  if (run.status === 'queued' || run.status === 'running') return <Alert tone="info">{working}</Alert>;
  if (run.status === 'failed') return <Alert tone="error" title="The run failed. It used no run.">{run.errorDetail ?? run.error ?? 'Try again.'}</Alert>;
  return null;
}

function Feedback({ build, act, kind, face, label }: { build: BuildView; act: StepActions; kind: 'moments' | 'words'; face?: string; label: string }): ReactNode {
  const [text, setText] = useState('');
  return (
    <div className="lw-partners-test-send">
      <Input label="What to change" value={text} maxLength={500} onChange={(e) => setText(e.currentTarget.value)} />
      <RunButton build={build} label={label} busy={act.busy} onRun={() => act.run(kind, { ...(face !== undefined ? { face } : {}), ...(text.trim() !== '' ? { feedback: text.trim() } : {}) })} />
    </div>
  );
}

function SpentAlert({ build }: { build: BuildView }): ReactNode {
  if (runsLeft(build) > 0) return null;
  return (
    <Alert tone="warning" title="This generation has used all its runs.">
      Keep what you have, or start a new generation tomorrow.
    </Alert>
  );
}

/** The role of a moment in a selection: `hero`, a beat number, or `rail`. */
const roleOf = (m: BuildMoment, s: BuildSelection): string => (s.hero === m.id ? 'hero' : String((m.id in s.beats ? s.beats[m.id] : m.beat) ?? 'rail'));

function withRole(s: BuildSelection, id: string, role: string): BuildSelection {
  const kept = s.kept.includes(id) ? s.kept : [...s.kept, id];
  if (role === 'hero') return { ...s, kept, hero: id };
  return { ...s, kept, hero: s.hero === id ? null : s.hero, beats: { ...s.beats, [id]: role === 'rail' ? null : Number(role) } };
}

function MomentRow({ m, s, beats, onChange }: { m: BuildMoment; s: BuildSelection; beats: number; onChange: (s: BuildSelection) => void }): ReactNode {
  const nudge = s.nudges[m.id] ?? 0;
  const label = momentLabel(m, nudge);
  const kept = s.kept.includes(m.id);
  const roles = [{ value: 'hero', label: 'Hero' }, ...Array.from({ length: beats }, (_, i) => ({ value: String(i + 1), label: `Beat ${i + 1}` })), { value: 'rail', label: 'Rail' }];
  const move = (by: number): void => onChange({ ...s, nudges: { ...s.nudges, [m.id]: nudge + by } });
  return (
    <tr>
      <td>
        <Checkbox label={`Keep ${label}`} checked={kept} onChange={(e) => onChange({ ...s, kept: e.target.checked ? [...s.kept, m.id] : s.kept.filter((k) => k !== m.id), hero: !e.target.checked && s.hero === m.id ? null : s.hero })} />
      </td>
      <td>
        <Select label={`Role of ${label}`} options={roles} value={roleOf(m, s)} onChange={(e) => onChange(withRole(s, m.id, e.target.value))} />
      </td>
      <td>{m.reason}</td>
      <td>
        <Button variant="ghost" size="sm" aria-label={`Earlier ${label}`} disabled={nudge <= -NUDGE_MAX} onClick={() => move(-1)}>
          -1 s
        </Button>
        <Button variant="ghost" size="sm" aria-label={`Later ${label}`} disabled={nudge >= NUDGE_MAX} onClick={() => move(1)}>
          +1 s
        </Button>
      </td>
    </tr>
  );
}

export function MomentsStep({ build, act }: StepProps): ReactNode {
  const p = build.proposals;
  const s = build.selection ?? EMPTY_SELECTION;
  const beats = p?.beats.length ?? 0;
  if (p === null) {
    return (
      <>
        <RunState build={build} kind="moments" working="The model reads the item and proposes moments." />
        <p className="lw-partners-muted">The model reads the parts of the item and proposes a hero and a moment for each beat.</p>
        <RunButton build={build} label="Propose moments" busy={act.busy} onRun={() => act.run('moments')} />
      </>
    );
  }
  const keptBeats = s.kept.filter((id) => id !== s.hero && roleOf(p.moments.find((m) => m.id === id) ?? { id, part: 0, at: 0, beat: null, reason: '' }, s) !== 'rail').length;
  return (
    <>
      <SpentAlert build={build} />
      <RunState build={build} kind="moments" working="The model proposes moments again." />
      <p className="lw-partners-chips">
        {`The model proposed ${p.moments.length} moments. Keep ${beats} beats and one hero.`}
        <Badge>{`Hero ${s.hero === null ? 0 : 1}`}</Badge>
        <Badge>{`Beats ${keptBeats}`}</Badge>
        <Badge>{`Kept ${s.kept.length}`}</Badge>
      </p>
      <table className="lw-partners-table" aria-label="Moments">
        <tbody>
          {p.moments.map((m) => (
            <MomentRow key={m.id} m={m} s={s} beats={beats} onChange={(selection) => act.patch({ selection })} />
          ))}
        </tbody>
      </table>
      <Feedback build={build} act={act} kind="moments" label="Regenerate" />
    </>
  );
}

const CUT_STATE: Record<string, string> = { queued: 'Queued', running: 'Cutting', cutting: 'Cutting', done: 'Cut', failed: 'Refused at this second' };

export function CutsStep({ build, act }: StepProps): ReactNode {
  const s = build.selection ?? EMPTY_SELECTION;
  const moments = (build.proposals?.moments ?? []).filter((m) => s.kept.includes(m.id));
  const scope = usePartnerScope();
  const stills = new Map(build.files.filter((f) => f.role === 'still' && f.locale === '').map((f) => [f.moment, f.id]));
  const cut = new Set(stills.keys());
  const run = lastRun(build, 'cut');
  const missing = moments.filter((m) => !cut.has(m.id)).length;
  return (
    <>
      <SpentAlert build={build} />
      <p className="lw-partners-muted">The renderer cuts each kept moment. A moved moment is cut again.</p>
      <table className="lw-partners-table" aria-label="Cuts">
        <thead>
          <tr>
            <th>Moment</th>
            <th>State</th>
            <th>Still</th>
          </tr>
        </thead>
        <tbody>
          {moments.map((m) => (
            <tr key={m.id}>
              <td>
                {momentLabel(m, s.nudges[m.id] ?? 0)}
                <small>{` ${s.hero === m.id ? 'Hero' : roleOf(m, s) === 'rail' ? 'Rail' : `Beat ${roleOf(m, s)}`}`}</small>
              </td>
              <td>{cut.has(m.id) ? 'Cut' : (CUT_STATE[run?.progress[m.id] ?? ''] ?? 'Not cut')}</td>
              <td>{stills.has(m.id) ? <img className="lw-partners-still" width={96} alt={`Still of ${momentLabel(m, s.nudges[m.id] ?? 0)}`} src={scope.href(`/landings/builds/${build.id}/files/${stills.get(m.id) ?? ''}`)} /> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <RunState build={build} kind="cut" working="The renderer cuts the moments." />
      {missing > 0 ? <RunButton build={build} label={run === undefined ? 'Cut the moments' : 'Retry the cuts'} busy={act.busy} onRun={() => act.run('cut')} /> : null}
    </>
  );
}

/** The words of one variant: its hooks, the beats in the first language, and the other languages. */
export function FaceWords({ build, status, act, face }: StepProps & { face: string }): ReactNode {
  const words = build.words[face];
  const primary = status.locales[0] ?? 'en';
  const first = words?.locales[primary];
  if (words === undefined || first === undefined) {
    return (
      <>
        <RunState build={build} kind="words" working="The model writes the words." />
        <RunButton build={build} label={`Write the words of variant ${face.toUpperCase()}`} busy={act.busy} onRun={() => act.run('words', { face })} />
      </>
    );
  }
  const missing = status.locales.filter((l) => words.locales[l] === undefined);
  return (
    <>
      <RadioGroup
        legend="Hook"
        items={words.hooks.map((h, i) => ({ value: String(i), label: `${h[0]} ${h[1]}` }))}
        value={String(words.hooks.findIndex((h) => h[0] === first.hook[0] && h[1] === first.hook[1]))}
        onChange={(i) => act.patch({ hooks: { [face]: Number(i) } })}
      />
      <table className="lw-partners-table" aria-label={`Beats of variant ${face.toUpperCase()}`}>
        <tbody>
          {first.beats.map((b, i) => (
            <tr key={i}>
              <td>{`Beat ${i + 1}`}</td>
              <td>{b.title}</td>
              <td>{b.line}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="lw-partners-chips" aria-label="Languages">
        {status.locales.map((l) => (
          <Badge key={l} tone={words.locales[l] === undefined ? 'neutral' : 'success'}>
            {l}
          </Badge>
        ))}
      </p>
      <RunState build={build} kind="translate" working="The model translates the words." />
      {missing.length > 0 ? <RunButton build={build} label="Translate" busy={act.busy} onRun={() => act.run('translate', { face, locales: missing })} /> : null}
      <Feedback build={build} act={act} kind="words" face={face} label="Write again" />
    </>
  );
}

export function WordsStep(props: StepProps): ReactNode {
  return (
    <>
      <SpentAlert build={props.build} />
      <FaceWords {...props} face="a" />
    </>
  );
}

const nextId = (vs: readonly BuildVariant[]): string | undefined => 'abcd'.split('').find((c) => !vs.some((v) => v.id === c));

export function VariantsStep({ build, status, act }: StepProps): ReactNode {
  const variants = build.variants.length > 0 ? build.variants : [{ id: 'a', media: 'still' as const }];
  const set = (next: BuildVariant[]): void => act.patch({ variants: next });
  const free = nextId(variants);
  return (
    <>
      <SpentAlert build={build} />
      <div className="lw-partners-two">
        {variants.map((v) => (
          <Card
            key={v.id}
            title={`Variant ${v.id.toUpperCase()}`}
            actions={
              v.id === 'a' ? null : (
                <Button variant="ghost" size="sm" onClick={() => set(variants.filter((x) => x.id !== v.id))}>
                  Remove
                </Button>
              )
            }
          >
            <ToggleGroup
              label={`Hero of variant ${v.id.toUpperCase()}`}
              items={[
                { value: 'clip', label: 'Clip' },
                { value: 'still', label: 'Still' },
              ]}
              value={v.media}
              onChange={(media) => set(variants.map((x) => (x.id === v.id ? { ...x, media: media as BuildVariant['media'] } : x)))}
            />
            {build.words[v.id] === undefined ? <FaceWords build={build} status={status} act={act} face={v.id} /> : <p className="lw-partners-muted">The words are written.</p>}
          </Card>
        ))}
      </div>
      {free !== undefined && variants.length < VARIANTS_MAX ? (
        <Button variant="ghost" onClick={() => set([...variants, { id: free, media: 'still' }])}>
          Add variant
        </Button>
      ) : null}
      <p className="lw-partners-muted">A link picks its variants and their weights. The same visitor always sees the same variant.</p>
    </>
  );
}

export function PublishStep({ build, visibility, onVisibility }: StepProps & { visibility: string; onVisibility: (v: string) => void }): ReactNode {
  return (
    <>
      <h3>Checks</h3>
      {build.gaps.length === 0 ? (
        <Alert tone="success">Every check passes.</Alert>
      ) : (
        <Alert tone="warning" title="Publish waits until every check passes.">
          <ul aria-label="Checks">
            {build.gaps.map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
        </Alert>
      )}
      <RadioGroup
        legend="Visibility"
        value={visibility}
        onChange={onVisibility}
        items={[
          { value: 'private', label: 'Private: publish now. Only your links use it.' },
          { value: 'public', label: 'Public: ask to show it in the gallery of every partner. An operator reviews it first.' },
        ]}
      />
    </>
  );
}
