import type { ExperimentType } from './meta.mts';

/** The `meta.json` fields and the files that `lw lab new` writes for one type. */
export interface Starter {
  question: string;
  meta: Record<string, unknown>;
  /** File contents by path in the experiment folder. */
  files: Record<string, string>;
}

const UI_CURRENT = `// The shipped screen. Replace this placeholder with the component of the app, for example:
// export { default } from '../../../apps/client/src/screens/pricing.tsx';
export default function Current() {
  return <p>current: import the shipped screen here</p>;
}
`;

const UI_VARIANT = `// Variant a, built from the product's components. Export \`states\` (state name to props) to add states.
export default function VariantA() {
  return <p>variant a</p>;
}
`;

const DATA_CURRENT = `// The present rule. transform(input) gives the rows and the metrics of this variant.
export function transform(input: unknown): { rows: Array<Record<string, unknown>>; metrics: Record<string, number> } {
  const rows = Array.isArray(input) ? (input as Array<Record<string, unknown>>) : [];
  return { rows, metrics: { rows: rows.length } };
}
`;

const MODEL_CASES = `${JSON.stringify({ id: 'case-1', input: 'The input of the first case.', expected: 'The expected output.' })}\n`;

const MODEL_VARIANTS = `${JSON.stringify([{ id: 'current', profile: 'default', prompt: 'Answer the input.' }], null, 2)}\n`;

const MODEL_RUBRIC = `# Rubric

Score 1 when the output answers the input correctly and completely. Score 0 otherwise.
Give the reason in one sentence.
`;

const STARTERS: Record<ExperimentType, Starter> = {
  ui: {
    question: 'Which screen design do we build?',
    meta: {},
    files: { 'variants/current.tsx': UI_CURRENT, 'variants/a.tsx': UI_VARIANT },
  },
  data: {
    question: 'Which rule gives the better result?',
    meta: { variants: [{ id: 'current', name: 'Current' }] },
    files: { 'input/.gitkeep': '', 'variants/current.mts': DATA_CURRENT },
  },
  model: {
    question: 'Which model, prompt or setting do we use?',
    meta: { variants: [{ id: 'current', name: 'Current' }], scorer: 'judge' },
    files: { 'cases.jsonl': MODEL_CASES, 'variants.json': MODEL_VARIANTS, 'rubric.md': MODEL_RUBRIC },
  },
  review: {
    question: 'What do people think of these items?',
    meta: {
      variants: [
        { id: 'current', name: 'Current' },
        { id: 'a', name: 'A' },
      ],
      ask: { kind: 'pair', question: 'Which one is better?', blind: true },
    },
    files: { 'items/.gitkeep': '' },
  },
};

export function starterFor(type: ExperimentType): Starter {
  return STARTERS[type];
}
