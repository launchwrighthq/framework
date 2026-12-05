import type { ComponentType } from 'react';
import type { AnswerDraft, AnswerRecord, AnswersResponse, ExperimentDetail, RunDetail } from '../types.mts';

/** What an extension sees: the experiment, the switcher values, the newest run and the answer API of the SDK. */
export interface LabExtensionApi {
  experiment: ExperimentDetail;
  /** The choices of the view, as the query string keeps them. */
  switches: Readonly<Record<string, string>>;
  run: RunDetail | null;
  answer(draft: AnswerDraft): Promise<AnswerRecord>;
  results(): Promise<AnswersResponse>;
}

export interface LabExtensionProps {
  lab: LabExtensionApi;
}

export const EXTENSION_SLOTS = ['toolbar', 'tab', 'below'] as const;
export type LabExtensionSlot = (typeof EXTENSION_SLOTS)[number];

/** The exports of `lab/<slug>/extend.tsx`. Each slot is optional. */
export type LabExtension = Partial<Record<LabExtensionSlot, ComponentType<LabExtensionProps>>>;
