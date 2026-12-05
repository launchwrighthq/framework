import { Alert, Button } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { AnswerControl } from '../answers/AnswerControl.tsx';
import { PersonName } from '../answers/PersonName.tsx';
import { ReopenedNotice } from '../answers/ReopenedNotice.tsx';
import type { Answers } from '../answers/use-answers.mts';
import { ResultsTable } from '../compare/ResultsTable.tsx';
import { useLab } from '../context.mts';
import type { AnswerDraft, ExperimentDetail } from '../types.mts';
import { useLoad } from '../use-load.mts';
import { resultKeys, reviewOptions } from './review-options.mts';
import { ReviewSides } from './ReviewSides.tsx';

export interface ReviewViewProps {
  detail: ExperimentDetail;
  answers: Answers;
  toolbar?: ReactNode;
}

/** The answer kit at full size: one item at a time, the controls, the progress, then the results. */
export function ReviewView({ detail, answers, toolbar }: ReviewViewProps): ReactNode {
  const { api, person, location } = useLab();
  const e = detail.experiment;
  const items = useLoad(person ? () => api.items(e.slug, person) : null, [api, e.slug, person]);
  const list = items.data ?? [];
  const reopened = new Set(answers.data?.reopened ?? []);
  const answered = new Set((answers.data?.mine ?? []).map((a) => a.item).filter((id) => !reopened.has(id)));
  const asked = location.query.get('item');
  const index = Math.max(0, list.findIndex((it) => (asked ? it.id === asked : !answered.has(it.id))));
  const item = list[index];
  const ask = e.ask;
  const go = (i: number): void => location.setQuery({ item: list[i]?.id ?? null });
  const send = async (value: string | number, note: string | undefined): Promise<void> => {
    if (!item || !ask) return;
    await answers.send({ item: item.id, kind: ask.kind, value, ...(note ? { note } : {}) } as AnswerDraft);
    if (index + 1 < list.length) go(index + 1);
  };
  const mine = item ? answers.mineFor(item.id) : undefined;
  const results = answers.data?.results ?? null;

  return (
    <div className="lab-view lab-review">
      <PersonName />
      {toolbar}
      {items.error ? <Alert tone="error" title="The items did not load">{items.error.message}</Alert> : null}
      {item && ask ? (
        <>
          <div className="lab-review-head">
            <h2 className="lab-section-title">{`Item ${index + 1} of ${list.length}`}</h2>
            <span className="lab-muted">{`You answered ${answered.size} of ${list.length}.`}</span>
            <Button variant="ghost" size="sm" disabled={index === 0} onClick={() => go(index - 1)}>
              Previous
            </Button>
            <Button variant="ghost" size="sm" disabled={index + 1 >= list.length} onClick={() => go(index + 1)}>
              Next item
            </Button>
          </div>
          <ReviewSides item={item} />
          <ReopenedNotice answers={answers} item={item.id} />
          <AnswerControl
            key={`${item.id}:${answers.data ? 'read' : 'reading'}`}
            kind={ask.kind}
            options={reviewOptions(e, item)}
            initial={mine ? { value: mine.value, ...(mine.note ? { note: mine.note } : {}) } : undefined}
            onSend={send}
            sendLabel={index + 1 < list.length ? 'Next' : 'Send'}
          />
        </>
      ) : null}
      <section className="lab-review-results">
        <h2 className="lab-section-title">Results</h2>
        {results && ask ? (
          <ResultsTable kind={ask.kind} keys={resultKeys(e)} results={results} />
        ) : (
          <p className="lab-muted">Shown after the last answer, or after lw lab unblind.</p>
        )}
      </section>
    </div>
  );
}
