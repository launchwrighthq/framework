// The answer store: `lab/<slug>/answers/<person>/<item>.json`, one file per person and item. A
// second answer replaces the first. Each answer keeps the sha256 of the files the person judged,
// and an answer whose files changed since then opens again: it counts nowhere until answered anew.
// A choice of a blind `review` travels as the side letter that the person saw, and is stored as the
// variant id, so the browser never learns which variant a side shows.
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { hashFile, pathKind, readTextOrNull } from '@launchwrighthq/kernel/fs';
import { type AnswerKind, type AnswerRecord, answerInput, answerRecord, ITEM_RE, PERSON_RE } from './answer.mts';
import { type AnswerResults, answerResults, type CountedAnswer } from './answer-results.mts';
import { type BlindKey, blindOrder, isUnblinded, readKey, sideVariant, variantSide } from './blind.mts';
import { experimentDir, namesIn } from './folder.mts';
import type { ExperimentType } from './meta.mts';

/** The labels of kind `label` when `ask.labels` is not set. */
export const DEFAULT_LABELS: readonly string[] = ['good', 'redo'];

/** The fields of an experiment that the answer kit reads. `ExperimentSummary` has them all. */
export interface AnswerSubject {
  slug: string;
  type: ExperimentType;
  variants: ReadonlyArray<{ id: string }>;
  ask?: { kind: AnswerKind; labels?: string[] | undefined; blind?: boolean | undefined } | undefined;
  custom?: { page: string } | undefined;
}

export interface AnswersView {
  kind: AnswerKind;
  blind: boolean;
  /** True when the person has a fresh answer for every item. */
  complete: boolean;
  /** The person's fresh answers. A blind `review` choice holds the side letter, not the variant id. */
  mine: AnswerRecord[];
  /** The items whose answer of the person opened again because a judged file changed. */
  reopened: string[];
  /** Null for a blind question before the person's last answer and before `lw lab unblind`. */
  results: AnswerResults | null;
}

function refused(code: string, message: string, context: Record<string, unknown> = {}): LaunchwrightError {
  return new LaunchwrightError(code, message, { context: { status: 400, ...context } });
}

/** The names of the files or folders in `dir`, sorted, without the ones that start with a dot. */
async function entries(dir: string, kind: 'file' | 'dir'): Promise<string[]> {
  return (await namesIn(dir, kind)).filter((name) => !name.startsWith('.')).sort();
}

/** The ask of `subject`, or a 400 refusal when the experiment asks nothing. */
export function askOf(subject: AnswerSubject): NonNullable<AnswerSubject['ask']> {
  if (subject.ask === undefined) throw refused('lab.answer.no_ask', `Experiment ${subject.slug} asks nothing: meta.json has no ask.`, { slug: subject.slug });
  return subject.ask;
}

/** The files of `items/<item>/` by variant id, for the variants of `subject` only, in their order. */
export async function itemFiles(root: string, subject: AnswerSubject, item: string): Promise<Map<string, string>> {
  const files = await entries(join(experimentDir(root, subject.slug), 'items', item), 'file');
  const byId = new Map(files.map((name) => [name.slice(0, name.length - extname(name).length), name]));
  return new Map(subject.variants.flatMap((v) => (byId.has(v.id) ? [[v.id, byId.get(v.id) as string] as const] : [])));
}

/** The items people answer about: the item folders of `review`, the case ids of `model`, else `main`. */
export async function answerItems(root: string, subject: AnswerSubject): Promise<string[]> {
  const dir = experimentDir(root, subject.slug);
  if (subject.type === 'review') return entries(join(dir, 'items'), 'dir');
  if (subject.type !== 'model') return ['main'];
  const text = (await readTextOrNull(join(dir, 'cases.jsonl'))) ?? '';
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line, i) => {
      try {
        return String((JSON.parse(line) as { id: unknown }).id);
      } catch (cause) {
        throw new LaunchwrightError('lab.answer.cases', `lab/${subject.slug}/cases.jsonl line ${i + 1} is not JSON.`, { cause });
      }
    });
}

/** The variant ids of an item, in the order of `meta.json`. */
export async function itemVariants(root: string, subject: AnswerSubject, item: string): Promise<string[]> {
  if (subject.type === 'review') return [...(await itemFiles(root, subject, item)).keys()];
  return subject.variants.map((v) => v.id);
}

/** Repository paths of the files that a person judges for `item`. */
async function judgedPaths(root: string, subject: AnswerSubject, item: string): Promise<string[]> {
  const rel = `lab/${subject.slug}`;
  const custom = subject.custom ? [`${rel}/${subject.custom.page}`] : [];
  if (subject.type === 'review') return [...[...(await itemFiles(root, subject, item)).values()].map((name) => `${rel}/items/${item}/${name}`), ...custom];
  if (subject.type === 'model') return [`${rel}/cases.jsonl`, `${rel}/variants.json`, ...custom];
  return [...(await entries(join(experimentDir(root, subject.slug), 'variants'), 'file')).map((name) => `${rel}/variants/${name}`), ...custom];
}

/** The sha256 of each judged file of `item` that exists, by repository path. */
export async function judgedFiles(root: string, subject: AnswerSubject, item: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const path of await judgedPaths(root, subject, item)) {
    if ((await pathKind(join(root, path))) === 'file') out[path] = await hashFile(join(root, path));
  }
  return out;
}

/** The two variants of a `pair` answer, A first: the person's blind order, else the item order. */
export async function pairSides(root: string, subject: AnswerSubject, person: string, item: string, key?: BlindKey): Promise<string[]> {
  const variants = await itemVariants(root, subject, item);
  if (variants.length < 2) throw refused('lab.answer.pair', `Item ${item} of ${subject.slug} has ${variants.length} variant(s). A pair needs two.`, { item });
  const order = subject.ask?.blind ? blindOrder(key ?? (await readKey(experimentDir(root, subject.slug))), subject.slug, person, item, variants) : variants;
  return order.slice(0, 2);
}

/** True for a `choice` question of a blind `review`, whose answers name a side letter. */
function blindChoice(subject: AnswerSubject): boolean {
  return subject.type === 'review' && subject.ask?.blind === true && subject.ask.kind === 'choice';
}

async function personOrder(root: string, subject: AnswerSubject, person: string, item: string, key?: BlindKey): Promise<string[]> {
  return blindOrder(key ?? (await readKey(experimentDir(root, subject.slug))), subject.slug, person, item, await itemVariants(root, subject, item));
}

/**
 * `input` with the side letter of a blind `review` choice replaced by the variant id that the
 * person sees on that side. Any other input stays as it is, and the schema check refuses a bad one.
 */
async function sideToVariant(root: string, subject: AnswerSubject, input: unknown): Promise<unknown> {
  if (!blindChoice(subject) || typeof input !== 'object' || input === null) return input;
  const { kind, item, person, value } = input as Record<string, unknown>;
  if (kind !== 'choice' || typeof item !== 'string' || typeof person !== 'string' || !ITEM_RE.test(item) || !PERSON_RE.test(person)) return input;
  if (!(await answerItems(root, subject)).includes(item)) return input;
  const variant = sideVariant(await personOrder(root, subject, person, item), String(value));
  if (variant === undefined) throw refused('lab.answer.side', `Item ${item} of ${subject.slug} has no side ${String(value)}. A blind choice names a side: A, B, and so on.`, { item, value });
  return { ...input, value: variant };
}

/** `record` as its person sees it: a blind `review` choice holds the side letter of its variant. */
export async function shownAnswer(root: string, subject: AnswerSubject, record: AnswerRecord, key?: BlindKey): Promise<AnswerRecord> {
  if (!blindChoice(subject) || record.kind !== 'choice') return record;
  const side = variantSide(await personOrder(root, subject, record.person, record.item, key), record.value);
  if (side === undefined) {
    throw new LaunchwrightError('lab.answer.side', `The answer of ${record.person} about item ${record.item} names variant ${record.value}, which the item does not show.`, {
      context: { item: record.item, person: record.person },
    });
  }
  return { ...record, value: side };
}

async function checkValue(root: string, subject: AnswerSubject, item: string, kind: AnswerKind, value: unknown, person: string): Promise<void> {
  const ask = askOf(subject);
  if (kind !== ask.kind) throw refused('lab.answer.kind', `Experiment ${subject.slug} asks for a ${ask.kind} answer, not ${kind}.`, { kind });
  if (!(await answerItems(root, subject)).includes(item)) throw refused('lab.answer.item', `Experiment ${subject.slug} has no item ${item}.`, { item });
  if (kind === 'choice' && !(await itemVariants(root, subject, item)).includes(String(value))) {
    throw refused('lab.answer.variant', `Item ${item} of ${subject.slug} has no variant ${String(value)}.`, { value });
  }
  const labels = ask.labels ?? DEFAULT_LABELS;
  if (kind === 'label' && !labels.includes(String(value))) throw refused('lab.answer.label', `Label ${String(value)} is not one of ${labels.join(', ')}.`, { value });
  if (kind === 'pair') await pairSides(root, subject, person, item);
}

/**
 * Checks `input` with the answer schema and the experiment, then writes it with the time and the
 * sha256 of each judged file. A refusal is a `LaunchwrightError` with context status 400.
 */
export async function writeAnswer(root: string, subject: AnswerSubject, input: unknown, clock: Clock = systemClock): Promise<AnswerRecord> {
  const parsed = answerInput.safeParse(await sideToVariant(root, subject, input));
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.') || 'answer'}: ${i.message}`);
    throw refused('lab.answer.invalid', `The answer breaks the answer schema: ${issues.join('; ')}.`, { issues });
  }
  const answer = parsed.data;
  await checkValue(root, subject, answer.item, answer.kind, answer.value, answer.person);
  const record = answerRecord.parse({ ...answer, at: clock.date().toISOString(), files: await judgedFiles(root, subject, answer.item) });
  const dir = join(experimentDir(root, subject.slug), 'answers', answer.person);
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${answer.item}.json`);
  await writeFile(`${path}.tmp`, `${JSON.stringify(record, null, 2)}\n`);
  await rename(`${path}.tmp`, path);
  return record;
}

/** Every answer file of an experiment. A file that breaks the schema throws `lab.answer.file`. */
export async function readAnswers(root: string, slug: string): Promise<AnswerRecord[]> {
  const base = join(experimentDir(root, slug), 'answers');
  const out: AnswerRecord[] = [];
  for (const person of await entries(base, 'dir')) {
    for (const name of (await entries(join(base, person), 'file')).filter((n) => n.endsWith('.json'))) {
      const rel = `lab/${slug}/answers/${person}/${name}`;
      let parsed: ReturnType<typeof answerRecord.safeParse>;
      try {
        parsed = answerRecord.safeParse(JSON.parse((await readTextOrNull(join(base, person, name))) ?? ''));
      } catch (cause) {
        throw new LaunchwrightError('lab.answer.file', `${rel} is not JSON. Delete it, or answer again.`, { cause, context: { path: rel } });
      }
      if (!parsed.success || parsed.data.person !== person || `${parsed.data.item}.json` !== name) {
        throw new LaunchwrightError('lab.answer.file', `${rel} breaks the answer schema or names another person or item. Delete it, or answer again.`, { context: { path: rel } });
      }
      out.push(parsed.data);
    }
  }
  return out;
}

function sameFiles(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

/** The answers of the items that exist: `fresh` when their judged files did not change, else `stale`. */
async function sortedAnswers(root: string, subject: AnswerSubject): Promise<{ fresh: AnswerRecord[]; stale: AnswerRecord[] }> {
  const items = new Set(await answerItems(root, subject));
  const hashes = new Map<string, Record<string, string>>();
  const fresh: AnswerRecord[] = [];
  const stale: AnswerRecord[] = [];
  for (const record of await readAnswers(root, subject.slug)) {
    if (!items.has(record.item)) continue;
    if (!hashes.has(record.item)) hashes.set(record.item, await judgedFiles(root, subject, record.item));
    (sameFiles(record.files, hashes.get(record.item) as Record<string, string>) ? fresh : stale).push(record);
  }
  return { fresh, stale };
}

/** The answers whose judged files did not change, for the items that exist. */
export async function freshAnswers(root: string, subject: AnswerSubject): Promise<AnswerRecord[]> {
  return (await sortedAnswers(root, subject)).fresh;
}

async function counted(root: string, subject: AnswerSubject, records: readonly AnswerRecord[]): Promise<CountedAnswer[]> {
  const key = await readKey(experimentDir(root, subject.slug));
  const out: CountedAnswer[] = [];
  for (const record of records) {
    const variants = record.kind === 'pair' ? await pairSides(root, subject, record.person, record.item, key) : await itemVariants(root, subject, record.item);
    out.push({ record, variants });
  }
  return out;
}

/** The fresh answers of `person` and the results. A blind question hides the results from a person with an item left, until unblind. */
export async function answersView(root: string, subject: AnswerSubject, person?: string): Promise<AnswersView> {
  const ask = askOf(subject);
  const { fresh, stale } = await sortedAnswers(root, subject);
  const mine = person === undefined ? [] : fresh.filter((a) => a.person === person);
  const reopened = person === undefined ? [] : stale.filter((a) => a.person === person).map((a) => a.item);
  const items = await answerItems(root, subject);
  const complete = person !== undefined && items.length > 0 && items.every((item) => mine.some((a) => a.item === item));
  const blind = ask.blind === true;
  const hidden = blind && !complete && !(await isUnblinded(experimentDir(root, subject.slug)));
  const variants = subject.variants.map((v) => v.id);
  const results = hidden ? null : answerResults(ask.kind, variants, await counted(root, subject, fresh), ask.labels ?? DEFAULT_LABELS);
  const key = blindChoice(subject) ? await readKey(experimentDir(root, subject.slug)) : undefined;
  const shown = await Promise.all(mine.map((record) => shownAnswer(root, subject, record, key)));
  return { kind: ask.kind, blind, complete, mine: shown, reopened, results };
}
