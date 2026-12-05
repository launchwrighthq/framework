import type { ReactNode } from 'react';
import { useLab } from '../context.mts';
import type { AnswerDraft, ExperimentSummary } from '../types.mts';
import { AnswerControl } from './AnswerControl.tsx';
import { answerOptions } from './options.mts';
import { PersonName } from './PersonName.tsx';
import { ReopenedNotice } from './ReopenedNotice.tsx';
import type { Answers } from './use-answers.mts';

export interface AnswerPanelProps {
  experiment: ExperimentSummary;
  answers: Answers;
  /** `main`, or the open case of a model experiment. Null when no item is open. */
  item: string | null;
}

/** The question for people, the answer controls and the answers so far. */
export function AnswerPanel({ experiment, answers, item }: AnswerPanelProps): ReactNode {
  const { person } = useLab();
  const ask = experiment.ask;
  if (!ask) return null;
  const data = answers.data;
  const results = data?.results ?? null;
  const mine = item ? answers.mineFor(item) : undefined;
  const send = async (value: string | number, note: string | undefined): Promise<void> => {
    if (!item) return;
    await answers.send({ item, kind: ask.kind, value, ...(note ? { note } : {}) } as AnswerDraft);
  };
  return (
    <aside className="lab-panel" aria-label="Answer">
      <h2>Answer</h2>
      <PersonName />
      <p className="lab-panel-question">{item && item !== 'main' ? `Case ${item}: ${ask.question}` : ask.question}</p>
      {!person ? null : item === null ? (
        <p className="lab-muted">Open a case to answer.</p>
      ) : (
        <>
          <ReopenedNotice answers={answers} item={item} />
          <AnswerControl
            key={`${item}:${data ? 'read' : 'reading'}`}
            kind={ask.kind}
            options={answerOptions(experiment, results, person)}
            initial={mine ? { value: mine.value, ...(mine.note ? { note: mine.note } : {}) } : undefined}
            onSend={send}
          />
          <p className="lab-muted lab-path">{`answers/${person}/${item}.json`}</p>
        </>
      )}
      {answers.error ? <p className="lab-error">{answers.error.message}</p> : null}
      {results ? (
        <p>
          <strong>{`Answers so far: ${results.people} people`}</strong>
        </p>
      ) : data?.blind ? (
        <p className="lab-muted">Results show after the last answer, or after lw lab unblind.</p>
      ) : null}
      <p className="lab-muted">Pick in the header closes the question.</p>
    </aside>
  );
}
