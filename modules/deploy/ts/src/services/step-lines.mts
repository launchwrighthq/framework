// The start and end lines of a deploy step, with the title and the messages of its entry.
import type { DeployStep, StepState } from '../drivers/step/contract.mts';
import type { StepEntry } from './environments.mts';
import type { Masker } from './mask.mts';

/** The state of a step line: a record state, or `started` for the start line, which no record holds. */
export type StepLineState = StepState | 'started';

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

/** One step line: name, state, duration and the summary. */
export function stepLine(name: string, state: StepLineState, ms: number | null, summary?: string): string {
  return [name.padEnd(12), state.padEnd(9), (ms === null ? '' : seconds(ms)).padStart(7), ...(summary ? [summary] : [])].join(' ').trimEnd();
}

/** The masked texts of the start and end lines of one step. */
export interface StepTexts {
  title: string;
  start: string;
  done?: string;
  failed?: string;
}

/** The texts of a step: the fields of its entry, else the title of its kind, else its name. */
export function stepTexts(entry: StepEntry, step: DeployStep, mask: Masker): StepTexts {
  const m = entry.messages ?? {};
  const title = mask(m.title ?? step.title ?? entry.name);
  return {
    title,
    start: m.start === undefined ? title : mask(m.start),
    ...(m.done === undefined ? {} : { done: mask(m.done) }),
    ...(m.failed === undefined ? {} : { failed: mask(m.failed) }),
  };
}

/**
 * The summary of the end line. A failed step gives `<failed>: <error>`. A changed step gives its
 * `done` text when it has one. Every other step gives `<title>: <summary>`, else the title.
 */
export function endSummary(texts: StepTexts, state: StepState, summary?: string, error?: string): string {
  if (state === 'failed') {
    const head = texts.failed ?? `${texts.title} failed`;
    return error === undefined ? head : `${head}: ${error}`;
  }
  if (state === 'changed' && texts.done !== undefined) return texts.done;
  return summary ? `${texts.title}: ${summary}` : texts.title;
}
