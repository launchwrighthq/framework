import { Alert } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { Answers } from './use-answers.mts';

/** The notice for an item whose answer of the current person opened again. */
export function ReopenedNotice({ answers, item }: { answers: Answers; item: string }): ReactNode {
  if (!answers.data?.reopened.includes(item)) return null;
  return <Alert tone="warning">Your answer was opened again: a file changed.</Alert>;
}
