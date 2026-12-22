/** @jsxImportSource react */
// The review of a change: what it stops, which pools do not follow, and the reason. Nothing is
// saved before the confirm button.
import { Icon, useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Alert, Button, Checkbox, Dialog, ListSkeleton, Textarea, useNow } from '@launchwrighthq/ui/react';
import { type FormEvent, type ReactNode, useState } from 'react';
import type { SettingChange } from '../../services/setting-change.mts';
import type { FleetState } from '../../services/state.mts';
import type { PreviewView } from '../http/changes.mts';
import { changeLine, type Exception, exceptions, reviewEffects, reviewHead, reviewLead } from './gpu-review-text.mts';
import type { Target } from './gpu-target.mts';

export interface Review {
  target: Target;
  changes: SettingChange[];
}

/** The longest reason that the save endpoint takes. */
const REASON_LENGTH = 500;

function Effects({ state, preview, changes }: { state: FleetState; preview: PreviewView; changes: readonly SettingChange[] }): ReactNode {
  const now = useNow();
  const lead = reviewLead(state, preview, changes, now);
  return (
    <>
      {lead.length === 0 ? null : <p>{lead.join(' ')}</p>}
      <ul className="lw-gpu-effects" aria-label="What happens">
        {reviewEffects(state, preview).map((effect) => (
          <li key={effect.text}>
            <Icon name={effect.icon} size={18} />
            <span>
              {effect.text}
              {effect.names.map((name) => (
                <span key={name} className="lw-gpu-muted">
                  {name}
                </span>
              ))}
            </span>
          </li>
        ))}
      </ul>
      {preview.uncertain ? <p>The plan file can hold another value under the live one. The console sees it after the next pass, so more or fewer machines can stop.</p> : null}
    </>
  );
}

/** One check box per group or pool that keeps its own value. */
function Followers({ list, chosen, onChange }: { list: readonly Exception[]; chosen: ReadonlySet<string>; onChange: (next: ReadonlySet<string>) => void }): ReactNode {
  return list.map(({ own, change, text }) => (
    <div key={change.key} className="lw-gpu-lines">
      <span className="lw-gpu-wrap">{text}</span>
      <Checkbox
        label={`Change ${own.level} ${own.name} too`}
        checked={chosen.has(change.key)}
        onChange={(event) => {
          const next = new Set(chosen);
          if (event.currentTarget.checked) next.add(change.key);
          else next.delete(change.key);
          onChange(next);
        }}
      />
    </div>
  ));
}

function ReviewBody({ state, review, onBack, onSaved }: { state: FleetState; review: Review; onBack: () => void; onSaved: () => void }): ReactNode {
  const { client } = useConsole();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [reason, setReason] = useState('');
  const others = exceptions(state, review.changes);
  const changes = [...review.changes, ...others.filter((other) => chosen.has(other.change.key)).map((other) => other.change)];
  const body = { environment: state.environment, changes };
  const key = JSON.stringify(body);
  const preview = usePoll(async () => ({ key, view: await client.post<PreviewView>('/gpu/preview', body) }), null, { key });
  const save = useWrite((why: string) => client.post('/gpu/changes', { ...body, reason: why }), { done: 'Saved. The next pass uses it.', onDone: onSaved });
  const view = preview.data?.key === key ? preview.data.view : undefined;
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (view !== undefined && reason.trim() !== '') void save.run(reason.trim());
  };
  if (preview.error !== null) {
    return (
      <div className="lw-gpu-review">
        <Alert tone="error" title="This change cannot be saved.">
          {preview.error.message}
        </Alert>
        <div className="lw-gpu-footer">
          <Button variant="secondary" onClick={onBack}>
            Back
          </Button>
        </div>
      </div>
    );
  }
  return (
    <form className="lw-gpu-review" onSubmit={submit}>
      {review.changes.length < 2 ? null : (
        <ul className="lw-gpu-effects" aria-label="Changes">
          {review.changes.map((change) => (
            <li key={change.key}>
              <Icon name="chevron-right" size={18} />
              <span>{changeLine(state, change)}</span>
            </li>
          ))}
        </ul>
      )}
      {view === undefined ? <ListSkeleton rows={3} /> : <Effects state={state} preview={view} changes={changes} />}
      <Followers list={others} chosen={chosen} onChange={setChosen} />
      <Textarea label="Reason" required rows={2} maxLength={REASON_LENGTH} value={reason} onChange={(event) => setReason(event.currentTarget.value)} />
      {save.error === null ? null : <Alert tone="error">{save.error.message}</Alert>}
      <div className="lw-gpu-footer">
        <Button variant="secondary" onClick={onBack}>
          Back
        </Button>
        <Button type="submit" variant={view !== undefined && view.stops.length > 0 ? 'danger' : 'primary'} loading={save.busy} disabled={view === undefined || reason.trim() === ''}>
          {reviewHead(state, review.target, review.changes).confirm}
        </Button>
      </div>
    </form>
  );
}

export function ReviewDialog({ state, review, onBack, onSaved }: { state: FleetState; review: Review | null; onBack: () => void; onSaved: () => void }): ReactNode {
  return (
    <Dialog open={review !== null} onClose={onBack} title={review === null ? '' : reviewHead(state, review.target, review.changes).title} className="lw-console-form-dialog">
      {review === null ? null : <ReviewBody state={state} review={review} onBack={onBack} onSaved={onSaved} />}
    </Dialog>
  );
}
