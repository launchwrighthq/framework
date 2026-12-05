import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import type { LabApi } from '../api.mts';
import type { AnswerDraft, AnswerRecord, ExperimentDetail, RunDetail } from '../types.mts';
import type { LabExtensionApi } from './types.mts';

export interface ExtensionApiInput {
  api: LabApi;
  detail: ExperimentDetail;
  query: URLSearchParams;
  run: RunDetail | null;
  person: string | null;
  send(draft: AnswerDraft): Promise<AnswerRecord>;
}

/** The one prop of every extension slot. It holds no other app state. */
export function extensionApi({ api, detail, query, run, person, send }: ExtensionApiInput): LabExtensionApi {
  return {
    experiment: detail,
    switches: Object.fromEntries(query),
    run,
    answer: send,
    results: async () => {
      if (!person) throw new LaunchwrightError('lab.answer.person', 'Type your name in the answer panel before you read the results.');
      return api.answers(detail.experiment.slug, person);
    },
  };
}
