// The steps of the landing builder: which steps a template has, what keeps a step from being
// complete, the plan of the kept moments, and the checks of the words. Every function here is pure.
import {
  BUILDER_STEPS,
  type BuilderStep,
  type BuildFaceWords,
  type BuildLocaleWords,
  type BuildMoment,
  type BuildProposals,
  type BuildSelection,
  type BuildVariant,
  type LandingBuildRow,
  type LandingFileRow,
} from '../schema.mts';
import type { BuilderTemplate, CopyRule } from './builder-ports.mts';

export const BEATS_DEFAULT = 3;
export const WORDS_DEFAULT = { hook: 60, title: 40, line: 120 } as const;
/** The seconds that a partner may move a moment of the model, each way. */
export const NUDGE_MAX = 3;
export const VARIANTS_MAX = 4;
/** The hooks that a words run offers per variant. */
export const HOOKS = 3;
/** The variant that the words step writes first. */
export const FIRST_FACE = 'a';

/** The steps of a build: target, the middle steps of the template in their order, publish. */
export function stepsOf(template: BuilderTemplate): BuilderStep[] {
  return BUILDER_STEPS.filter((s) => s === 'target' || s === 'publish' || template.steps.includes(s));
}

export const beatsOf = (template: BuilderTemplate): number => template.beats ?? BEATS_DEFAULT;
export const limitsOf = (template: BuilderTemplate): { hook: number; title: number; line: number } => template.words ?? WORDS_DEFAULT;

/** The kept moments, with their nudged seconds and their beats, and the hero. */
export interface Plan {
  hero: BuildMoment;
  kept: BuildMoment[];
}

/** The plan of a selection, or the problems that keep the moments step open. */
export function planOf(proposals: BuildProposals | null, selection: BuildSelection | null, beats: number): { plan: Plan } | { problems: string[] } {
  if (proposals === null || selection === null) return { problems: ['no moment is kept'] };
  const byId = new Map(proposals.moments.map((m) => [m.id, m]));
  const kept = selection.kept.flatMap((id) => {
    const m = byId.get(id);
    if (m === undefined) return [];
    const beat = id in selection.beats ? (selection.beats[id] ?? null) : m.beat;
    return [{ ...m, at: Math.max(0, m.at + (selection.nudges[id] ?? 0)), beat }];
  });
  const problems: string[] = [];
  const hero = kept.find((m) => m.id === selection.hero);
  if (hero === undefined) problems.push('no hero is kept');
  for (let n = 1; n <= beats; n += 1) {
    const count = kept.filter((m) => m.beat === n).length;
    if (count !== 1) problems.push(`beat ${n} has ${count} kept moments, not 1`);
  }
  return hero === undefined || problems.length > 0 ? { problems } : { plan: { hero, kept } };
}

/** The problems of one language of words: the beat count, the lengths and the copy rules. */
export function wordsProblems(words: BuildLocaleWords | undefined, locale: string, template: BuilderTemplate, rules: readonly CopyRule[]): string[] {
  if (words === undefined) return [`${locale}: the words are missing`];
  const max = limitsOf(template);
  const beats = beatsOf(template);
  const out: string[] = [];
  if (words.beats.length !== beats) out.push(`${locale}: ${words.beats.length} beats, not ${beats}`);
  const texts: Array<[string, string, number]> = [
    ...words.hook.map((t, i): [string, string, number] => [`hook line ${i + 1}`, t, max.hook]),
    ...words.beats.flatMap((b, i): Array<[string, string, number]> => [
      [`beat ${i + 1} title`, b.title, max.title],
      [`beat ${i + 1} line`, b.line, max.line],
    ]),
  ];
  for (const [field, text, limit] of texts) {
    if (text.trim() === '') out.push(`${locale}: the ${field} is empty`);
    if (text.length > limit) out.push(`${locale}: the ${field} has ${text.length} characters, ${limit} at most`);
    for (const rule of rules) {
      const problem = rule.check(locale, text);
      if (problem !== null) out.push(`${locale}: the ${field} breaks ${rule.name}: ${problem}`);
    }
  }
  return out;
}

/** The problems of the words of one variant in every language of the page. */
export function faceProblems(face: string, words: BuildFaceWords | undefined, locales: readonly string[], template: BuilderTemplate, rules: readonly CopyRule[]): string[] {
  return locales.flatMap((l) => wordsProblems(words?.locales[l], l, template, rules)).map((p) => `variant ${face}, ${p}`);
}

/** The variants of the page: those of the build, or one variant when the template has no variants step. */
export function variantsOf(build: LandingBuildRow, template: BuilderTemplate): BuildVariant[] {
  if (template.steps.includes('variants') && build.variants.length > 0) return build.variants;
  return [{ id: FIRST_FACE, media: template.cut?.loop !== undefined ? 'clip' : 'still' }];
}

/** The kept moments without a cut in the language of the item: a still, and a loop when the template cuts one. */
export function missingCuts(plan: Plan, files: readonly LandingFileRow[], template: BuilderTemplate): string[] {
  const has = new Set(files.map((f) => `${f.moment}/${f.role}/${f.locale}`));
  const roles = template.cut?.loop !== undefined ? ['still', 'loop'] : ['still'];
  return plan.kept.filter((m) => roles.some((r) => !has.has(`${m.id}/${r}/`))).map((m) => m.id);
}

export interface StepFacts {
  build: LandingBuildRow;
  template: BuilderTemplate;
  files: readonly LandingFileRow[];
  locales: readonly string[];
  rules: readonly CopyRule[];
}

/** What keeps `step` from being complete. Empty: the next step may open. */
export function stepGaps(step: BuilderStep, f: StepFacts): string[] {
  const beats = beatsOf(f.template);
  const planned = planOf(f.build.proposals, f.build.selection, beats);
  if (step === 'moments') return 'problems' in planned ? planned.problems : [];
  if (step === 'cuts') return 'problems' in planned ? planned.problems : missingCuts(planned.plan, f.files, f.template).map((id) => `${id} is not cut`);
  if (step === 'words') return faceProblems(FIRST_FACE, f.build.words[FIRST_FACE], f.locales, f.template, f.rules);
  if (step === 'variants') return variantsOf(f.build, f.template).flatMap((v) => faceProblems(v.id, f.build.words[v.id], f.locales, f.template, f.rules));
  return [];
}

/** Why the build cannot move to `to`, or null: back to any step, forward one step past a complete one. */
export function stepRefusal(to: BuilderStep, f: StepFacts): string | null {
  const steps = stepsOf(f.template);
  const from = steps.indexOf(f.build.step as BuilderStep);
  const target = steps.indexOf(to);
  if (target < 0) return `the template ${f.template.name} has no step ${to}`;
  if (target <= from) return null;
  if (target > from + 1) return `${to} opens after ${steps[target - 1]}`;
  const gaps = stepGaps(f.build.step as BuilderStep, f);
  return gaps.length > 0 ? gaps.join('; ') : null;
}

/** Every gap of every step before publish. Empty: the build may publish. */
export function publishGaps(f: StepFacts): string[] {
  return stepsOf(f.template).flatMap((s) => (s === 'target' || s === 'publish' ? [] : stepGaps(s, f)));
}

/** The steps where a run of each kind runs. A new variant gets its words on the variants step. */
export const STEPS_OF_KIND: Readonly<Record<string, readonly BuilderStep[]>> = { moments: ['moments'], cut: ['cuts'], words: ['words', 'variants'], translate: ['words', 'variants'] };
