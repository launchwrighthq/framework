// Appends the `[contributes] gate` steps of an added module to `modules.ci.gate` of
// `launchwright.config.ts`, as text. `lw add` calls it when the project has `ci` already.
import { entries, insertEntry, lineIndent, matching, objectAt, quoted, rootObject } from './config-edit.mts';
import { CliError } from './registry.mts';

export interface GateStep {
  name: string;
  cmd: string;
}

function stepText(step: GateStep): string {
  return `{ name: ${quoted(step.name)}, cmd: ${quoted(step.cmd)} }`;
}

/** The `name` values of the step objects in the array literal at `open`. */
function namesIn(text: string, open: number): Set<string> {
  const inner = text.slice(open + 1, matching(text, open));
  return new Set([...inner.matchAll(/\bname\s*:\s*(['"])([^'"]*)\1/g)].map((m) => m[2] as string));
}

/** Adds `items` at the end of the array literal at `open`. A one-line array stays on one line. */
function appendToArray(text: string, open: number, items: string[]): string {
  const close = matching(text, open);
  const inner = text.slice(open + 1, close);
  if (inner.trim() === '') return `${text.slice(0, open + 1)}${items.join(', ')}${text.slice(close)}`;
  let end = close;
  while (/\s/.test(text[end - 1] as string)) end -= 1;
  const comma = text[end - 1] === ',';
  if (!inner.includes('\n')) return `${text.slice(0, comma ? end - 1 : end)}, ${items.join(', ')}${text.slice(end)}`;
  const first = open + 1 + (/^\s*/.exec(inner)?.[0].length ?? 0);
  const indent = lineIndent(text, first);
  return `${text.slice(0, end)}${comma ? '' : ','}${items.map((item) => `\n${indent}${item},`).join('')}${text.slice(end)}`;
}

/**
 * Adds each step of `steps` whose name `modules.ci.gate` does not hold. A config without
 * `modules.ci` comes back unchanged. Throws CliError, with the steps to add by hand, when
 * `modules.ci` or its `gate` is not a literal.
 */
export function addCiGateSteps(text: string, steps: readonly GateStep[]): string {
  if (steps.length === 0) return text;
  const modules = entries(text, rootObject(text)).entries.find((e) => e.key === 'modules');
  if (modules === undefined) return text;
  const ci = entries(text, objectAt(text, modules, 'modules')).entries.find((e) => e.key === 'ci');
  if (ci === undefined) return text;
  const byHand = steps.map(stepText).join(', ');
  const ciOpen = text.slice(ci.valueStart, ci.end).trimStart().startsWith('{') ? objectAt(text, ci, 'modules.ci') : -1;
  if (ciOpen === -1) throw new CliError(`launchwright.config.ts: modules.ci is not an object literal; add these steps to ci.gate by hand: ${byHand}`);
  const gate = entries(text, ciOpen).entries.find((e) => e.key === 'gate');
  if (gate === undefined) return insertEntry(text, ciOpen, 'gate', `[${byHand}]`);
  const gateOpen = gate.valueStart + (/^\s*/.exec(text.slice(gate.valueStart))?.[0].length ?? 0);
  if (text[gateOpen] !== '[') throw new CliError(`launchwright.config.ts: modules.ci.gate is not an array literal; add these steps by hand: ${byHand}`);
  const held = namesIn(text, gateOpen);
  const missing = steps.filter((s) => !held.has(s.name));
  return missing.length === 0 ? text : appendToArray(text, gateOpen, missing.map(stepText));
}
