import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import { useCallback } from 'react';
import { useLab } from '../context.mts';
import type { AnswerDraft, AnswerInput, AnswerRecord, AnswersResponse } from '../types.mts';
import { type Loaded, useLoad } from '../use-load.mts';

export interface Answers extends Loaded<AnswersResponse> {
  /** Sends one answer of the current person, then reads the answers again. */
  send(draft: AnswerDraft): Promise<AnswerRecord>;
  /** The answer of the current person about `item`, if any. */
  mineFor(item: string): AnswerRecord | undefined;
}

/** The answers of an experiment for the current person. It waits until the person has a name. */
export function useAnswers(slug: string, enabled: boolean): Answers {
  const { api, person } = useLab();
  const loaded = useLoad(enabled && person ? () => api.answers(slug, person) : null, [api, slug, person, enabled]);
  const { reload, data } = loaded;

  const send = useCallback(
    async (draft: AnswerDraft) => {
      if (!person) throw new LaunchwrightError('lab.answer.person', 'Type your name before you answer.');
      const answer = await api.answer(slug, { ...draft, person } as AnswerInput);
      reload();
      return answer;
    },
    [api, slug, person, reload],
  );
  const mineFor = useCallback((item: string) => data?.mine.find((a) => a.item === item), [data]);
  return { ...loaded, send, mineFor };
}
