// The work of each run kind: the moments, words and translate tasks of the model and the cuts of the
// renderer. A kind gives its reply and an `apply` that writes its result to the build in the
// transaction that ends the run, so a result reaches the build once.
import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { eq, sql } from 'drizzle-orm';
import { type BuildFaceWords, type BuildSelection, type LandingBuildRow, type LandingBuildRunRow, landingBuilds, landingFiles } from '../schema.mts';
import type { BuilderAssets, BuilderCutter, BuilderModel, BuilderPrice, BuilderTemplate, CopyRule, ModelUsage } from './builder-ports.mts';
import {
  answerSchema,
  BUILDER_RULES,
  type Checked,
  checkMoments,
  checkTranslate,
  checkWords,
  LANDING_TASK,
  momentsAnswer,
  momentsAsk,
  translateAnswer,
  translateAsk,
  wordsAnswer,
  wordsAsk,
} from './builder-prompts.mts';
import { beatsOf, type Plan, planOf } from './builder-steps.mts';

/** What the model runs of one run used. The run row keeps it when the run ends. */
export interface Spend {
  driver: string | null;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costMicros: number;
}

export const emptySpend = (): Spend => ({ driver: null, model: null, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costMicros: 0 });

export interface KindContext {
  run: LandingBuildRunRow;
  build: LandingBuildRow;
  template: BuilderTemplate;
  /** The languages of the page. The first is the language that a words run writes. */
  locales: readonly string[];
  rules: readonly CopyRule[];
  spend: Spend;
  model: BuilderModel | undefined;
  cutter: BuilderCutter | undefined;
  price: BuilderPrice;
  assets(): Promise<BuilderAssets>;
  /** Writes the state of each moment of a cut run while it runs. */
  progress(states: Record<string, string>): Promise<void>;
  jobId?: string | undefined;
}

export interface KindOutcome {
  reply: string | null;
  apply(tx: Db): Promise<void>;
}

/** The second answer of the model broke its checks too. */
export const badOutput = (problems: readonly string[]): LaunchwrightError =>
  new LaunchwrightError('partners.builder.bad_output', `The model answer broke its checks: ${problems.slice(0, 5).join('; ')}`, { context: { problems: problems.slice(0, 20) } });

const builderOff = (what: string): LaunchwrightError => new LaunchwrightError('partners.builder.off', `The landing builder has no ${what}.`, { context: { what } });

async function addSpend(c: KindContext, usage: ModelUsage, route: { driver: string; model: string }): Promise<void> {
  const s = c.spend;
  s.driver = route.driver;
  s.model = route.model;
  s.inputTokens += usage.inputTokens ?? 0;
  s.outputTokens += usage.outputTokens ?? 0;
  s.cacheReadTokens += usage.cacheReadTokens ?? 0;
  s.cacheWriteTokens += usage.cacheWriteTokens ?? 0;
  const usd = await c.price(route.driver, route.model, usage);
  s.costMicros += usd === null ? 0 : Math.round(usd * 1_000_000);
}

function jsonOf(text: string, json: unknown): unknown {
  if (json !== undefined) return json;
  try {
    return JSON.parse(text);
  } catch (err) {
    return { unparsed: text.slice(0, 200), error: messageOf(err) };
  }
}

/** Asks the model, and asks once more with the problems of an answer that breaks its checks. */
async function askChecked<T>(c: KindContext, name: string, schema: Parameters<typeof answerSchema>[1], content: string, check: (json: unknown) => Checked<T>): Promise<T> {
  const model = c.model;
  if (model === undefined) throw builderOff('model');
  const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [{ role: 'user', content }];
  const opts = { tenant: c.run.tenantId, actor: `user:${c.run.startedBy}`, ...(c.jobId !== undefined ? { jobId: c.jobId } : {}) };
  let problems: string[] = [];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const answer = await model.chat(LANDING_TASK, { system: BUILDER_RULES, messages, schema: answerSchema(name, schema) }, opts);
    await addSpend(c, answer.usage, answer.route);
    const checked = check(jsonOf(answer.text, answer.json));
    if ('value' in checked) return checked.value;
    problems = checked.problems;
    messages.push({ role: 'assistant', content: answer.text }, { role: 'user', content: `That answer was refused:\n- ${problems.join('\n- ')}\nAnswer again in full, fixing each problem.` });
  }
  throw badOutput(problems);
}

/** The kept moments that the model marked with a beat, and the moment of beat 1 as the hero. */
function firstSelection(moments: ReadonlyArray<{ id: string; beat: number | null }>): BuildSelection {
  const kept = moments.filter((m) => m.beat !== null).map((m) => m.id);
  return { kept, hero: moments.find((m) => m.beat === 1)?.id ?? kept[0] ?? null, beats: {}, nudges: {} };
}

async function runMoments(c: KindContext): Promise<KindOutcome> {
  const assets = await c.assets();
  const out = await askChecked(c, 'moments', momentsAnswer, momentsAsk(assets, c.template, c.run.feedback), (json) => checkMoments(json, assets, c.template));
  const proposals = { beats: out.beats, moments: out.moments };
  return {
    reply: out.reply,
    apply: async (tx) => {
      await tx.update(landingBuilds).set({ proposals, selection: firstSelection(out.moments) }).where(eq(landingBuilds.id, c.build.id));
    },
  };
}

function planNow(c: KindContext): Plan {
  const planned = planOf(c.build.proposals, c.build.selection, beatsOf(c.template));
  if ('problems' in planned) throw new LaunchwrightError('partners.builder.step', `The moments are not ready: ${planned.problems.join('; ')}`);
  return planned.plan;
}

const faceOf = (c: KindContext): string => c.run.face ?? 'a';

/** Writes one variant's words into the build, read again under its lock so a parallel write stays. */
async function writeFace(tx: Db, buildId: string, face: string, change: (now: BuildFaceWords | undefined) => BuildFaceWords): Promise<void> {
  const [row] = await tx.select({ words: landingBuilds.words }).from(landingBuilds).where(eq(landingBuilds.id, buildId)).for('update');
  const words = { ...(row?.words ?? {}), [face]: change(row?.words[face]) };
  await tx.update(landingBuilds).set({ words }).where(eq(landingBuilds.id, buildId));
}

async function runWords(c: KindContext): Promise<KindOutcome> {
  const assets = await c.assets();
  const locale = c.locales[0] ?? assets.locale;
  const ask = wordsAsk(assets, planNow(c), c.template, c.rules, { locale, feedback: c.run.feedback });
  const out = await askChecked(c, 'words', wordsAnswer, ask, (json) => checkWords(json, locale, c.template, c.rules));
  return { reply: out.reply, apply: (tx) => writeFace(tx, c.build.id, faceOf(c), () => ({ hooks: out.hooks, locales: { [locale]: out.words } })) };
}

async function runTranslate(c: KindContext): Promise<KindOutcome> {
  const from = c.locales[0] ?? 'en';
  const words = c.build.words[faceOf(c)]?.locales[from];
  if (words === undefined) throw new LaunchwrightError('partners.builder.step', `Variant ${faceOf(c)} has no words in ${from} to translate.`);
  const to = c.run.locales.length > 0 ? c.run.locales : c.locales.slice(1);
  const out = await askChecked(c, 'translate', translateAnswer, translateAsk(words, from, to, c.template, c.rules), (json) => checkTranslate(json, to, c.template, c.rules));
  return {
    reply: null,
    apply: (tx) => writeFace(tx, c.build.id, faceOf(c), (now) => ({ hooks: now?.hooks ?? [], locales: { ...(now?.locales ?? {}), ...out } })),
  };
}

interface CutFile {
  moment: string;
  role: 'still' | 'loop';
  locale: string;
  key: string;
  contentType: string;
  bytes: number | null;
}

/** One renderer call per moment, role and language. The renderer draws an image once per content hash, so a repeat draws nothing new. */
async function runCut(c: KindContext): Promise<KindOutcome> {
  const cutter = c.cutter;
  const cut = c.template.cut ?? (await c.assets()).cut;
  if (cutter === undefined || cut === undefined) throw builderOff('renderer');
  const plan = planNow(c);
  const states: Record<string, string> = Object.fromEntries(plan.kept.map((m) => [m.id, 'queued']));
  const files: CutFile[] = [];
  const roles: Array<['still' | 'loop', string]> = [['still', cut.still], ...(cut.loop !== undefined ? [['loop', cut.loop] as ['loop', string]] : [])];
  for (const m of plan.kept) {
    states[m.id] = 'running';
    await c.progress(states);
    for (const locale of ['', ...c.run.locales]) {
      for (const [role, template] of roles) {
        const props = { subject: c.build.subject, part: m.part, at: m.at, ...(locale !== '' ? { locale } : {}) };
        const stored = await cutter.renderToStorage(template, props, { format: role === 'loop' ? 'mp4' : 'png', ...(locale !== '' ? { locale } : {}) });
        files.push({ moment: m.id, role, locale, key: stored.key, contentType: stored.contentType, bytes: stored.bytes?.length ?? null });
      }
    }
    states[m.id] = 'done';
  }
  await c.progress(states);
  const apply = async (tx: Db): Promise<void> => {
    if (files.length === 0) return;
    await tx
      .insert(landingFiles)
      .values(files.map((f) => ({ ...f, tenantId: c.build.tenantId, buildId: c.build.id, runId: c.run.id })))
      .onConflictDoUpdate({
        target: [landingFiles.buildId, landingFiles.moment, landingFiles.role, landingFiles.locale],
        set: { key: sql`excluded.key`, contentType: sql`excluded.content_type`, bytes: sql`excluded.bytes`, runId: sql`excluded.run_id` },
      });
  };
  return { reply: null, apply };
}

/** The work of each run kind. */
export const RUN_KINDS: Record<string, (c: KindContext) => Promise<KindOutcome>> = { moments: runMoments, words: runWords, translate: runTranslate, cut: runCut };
