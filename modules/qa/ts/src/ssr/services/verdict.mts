// The pass rule of one URL at one width.

/** The largest share of pixels that may differ between the two screenshots: 0.1 %. */
export const MAX_DIFF_RATIO = 0.001;

/** A box whose size changed between the server document and the mounted page. */
export interface Resize {
  /** The order of the box in the document. */
  index: number;
  before: { width: number; height: number };
  after: { width: number; height: number };
}

/** What one probe measured. */
export interface ProbeFacts {
  /** The share of compared pixels that differ. */
  diffRatio: number;
  /** The nodes that hydration removed from `#app`. */
  removedNodes: number;
  /** The console errors and uncaught errors of the hydrated page. */
  consoleErrors: readonly string[];
  /** The `ClientOnly` boxes whose size changed at mount. */
  resized: readonly Resize[];
  /** Mini App: the boxes outside a `SessionGate` that moved when the sign-in ended. */
  moved?: number;
}

export interface Verdict {
  pass: boolean;
  /** One line per broken rule. Empty when the URL passes. */
  reasons: string[];
}

const percent = (ratio: number): string => `${(ratio * 100).toFixed(3)} %`;
const size = (s: { width: number; height: number }): string => `${Math.round(s.width)}x${Math.round(s.height)}`;

/** The verdict of `facts`: each rule that the URL breaks gives one reason. */
export function verdictOf(facts: ProbeFacts): Verdict {
  const reasons: string[] = [];
  if (facts.diffRatio > MAX_DIFF_RATIO) reasons.push(`pixels: ${percent(facts.diffRatio)} differ, the limit is ${percent(MAX_DIFF_RATIO)}`);
  if (facts.removedNodes > 0) reasons.push(`hydration removed ${facts.removedNodes} node(s) from #app`);
  if (facts.consoleErrors.length > 0) reasons.push(`console: ${facts.consoleErrors.length} error(s), first: ${facts.consoleErrors[0]}`);
  for (const r of facts.resized) reasons.push(`ClientOnly box ${r.index} changed size at mount: ${size(r.before)} to ${size(r.after)}`);
  if (facts.moved !== undefined && facts.moved > 0) reasons.push(`sign-in moved ${facts.moved} box(es) outside SessionGate`);
  return { pass: reasons.length === 0, reasons };
}
