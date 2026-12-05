import type { ReactNode } from 'react';
import type { ExperimentDetail } from '../types.mts';

/** The facts after the question: the ask, the scorer, the spec link, and the pick, ref or reason. */
export function HeaderFacts({ detail }: { detail: ExperimentDetail }): ReactNode {
  const e = detail.experiment;
  const ask = e.ask ? `Ask: ${e.ask.kind}${e.ask.blind ? ', blind' : ''}.` : null;
  const scorer = detail.meta.scorer ? `Scorer: ${detail.meta.scorer}` : null;
  const picked = e.picked?.length ? `Picked: ${e.picked.join(', ')}${e.note ? ` (${e.note})` : ''}` : null;
  return (
    <>
      {ask ? <span>{ask}</span> : null}
      {scorer ? <span>{scorer}</span> : null}
      {e.spec ? (
        <span>
          {'Spec: '}
          <a href={`/lab/files/${e.spec}`} target="_blank" rel="noreferrer">
            {e.spec}
          </a>
        </span>
      ) : null}
      {picked ? <span>{picked}</span> : null}
      {e.status === 'shipped' && e.ref ? <span>{`Shipped at ${e.ref}`}</span> : null}
      {e.status === 'dropped' && e.reason ? <span>{`Dropped: ${e.reason}`}</span> : null}
    </>
  );
}
