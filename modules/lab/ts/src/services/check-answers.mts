// The checks of `answers/<person>/<item>.json`: the answer schema, the names of the file, and a
// `choice` answer that names a variant the experiment has.
import { join } from 'node:path';
import { answerRecord } from './answer.mts';
import type { CheckFailure } from './check-types.mts';
import { namesIn, readJsonOrFault } from './folder.mts';

const FIX_SCHEMA = 'Answer again in the Lab app, or fix the file by contracts/lab/answer.schema.json.';

/** `variantIds` is null when `meta.json` is bad, which skips the variant rule. */
export async function answerFailures(dir: string, slug: string, variantIds: string[] | null): Promise<CheckFailure[]> {
  const out: CheckFailure[] = [];
  for (const person of (await namesIn(join(dir, 'answers'), 'dir')).sort()) {
    for (const name of (await namesIn(join(dir, 'answers', person), 'file')).filter((n) => !n.startsWith('.')).sort()) {
      const file = `answers/${person}/${name}`;
      const failure = await answerFailure(join(dir, file), file, person, name, variantIds);
      if (failure) out.push({ slug, ...failure });
    }
  }
  return out;
}

async function answerFailure(path: string, file: string, person: string, name: string, variantIds: string[] | null): Promise<Omit<CheckFailure, 'slug'> | null> {
  if (!name.endsWith('.json')) return { message: `${file} is not an answer file: answers/<person>/<item>.json`, fix: 'Move the file out of answers/.' };
  const json = await readJsonOrFault(path);
  if (json.fault !== undefined) return { message: `${file} ${json.fault}`, fix: FIX_SCHEMA };
  const parsed = answerRecord.safeParse(json.value);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.') || 'answer'}: ${i.message}`).join('; ');
    return { message: `${file} breaks the answer schema: ${issues}`, fix: FIX_SCHEMA };
  }
  const answer = parsed.data;
  if (answer.person !== person || `${answer.item}.json` !== name) {
    return { message: `${file} holds the answer of ${answer.person} about ${answer.item}`, fix: `Move it to answers/${answer.person}/${answer.item}.json.` };
  }
  if (answer.kind === 'choice' && variantIds !== null && !variantIds.includes(answer.value)) {
    return { message: `${file} names unknown variant ${answer.value}`, fix: `Answer again with one of ${variantIds.join(', ')}, or delete the file.` };
  }
  return null;
}
