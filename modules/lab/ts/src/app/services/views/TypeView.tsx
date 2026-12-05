import type { ReactNode } from 'react';
import type { Answers } from '../answers/use-answers.mts';
import type { ExperimentDetail } from '../types.mts';
import { CustomView } from './CustomView.tsx';
import { DataView } from './DataView.tsx';
import { ModelView } from './ModelView.tsx';
import { ReviewView } from './ReviewView.tsx';
import { UiView } from './UiView.tsx';
import type { RunState } from './use-run.mts';

export interface TypeViewProps {
  detail: ExperimentDetail;
  run: RunState;
  answers: Answers;
  /** The toolbar slot of an extension, placed after the switchers of the view. */
  toolbar?: ReactNode;
}

/** The view of the experiment's type. A custom page replaces the view, inside device frames for a ui experiment. */
export function TypeView({ detail, run, answers, toolbar }: TypeViewProps): ReactNode {
  const type = detail.experiment.type;
  if (type === 'ui') return <UiView detail={detail} toolbar={toolbar} />;
  if (detail.experiment.custom) return <CustomView detail={detail} toolbar={toolbar} />;
  if (type === 'data') return <DataView detail={detail} run={run} toolbar={toolbar} />;
  if (type === 'model') return <ModelView detail={detail} run={run} results={answers.data?.results ?? null} toolbar={toolbar} />;
  return <ReviewView detail={detail} answers={answers} toolbar={toolbar} />;
}
