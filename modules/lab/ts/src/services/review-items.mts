// The items of a `review` experiment as the answer kit shows them. In a blind question, the sides
// are `A`, `B`, ... in the person's seeded order, `key.json` records that order, and each file
// loads through a media URL that names the side, so the URL does not name the variant.
import { extname } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { PERSON_RE } from './answer.mts';
import { type AnswerSubject, answerItems, itemFiles } from './answers.mts';
import { blindOrder, readKey, recordOrders, sideName, sideVariant } from './blind.mts';
import { experimentDir } from './folder.mts';

export type ItemMedia = 'audio' | 'video' | 'image' | 'text';

export interface ReviewSide {
  side: string;
  url: string;
  media: ItemMedia;
}

export interface ReviewItem {
  id: string;
  sides: ReviewSide[];
}

const MEDIA: Record<string, ItemMedia> = {
  '.mp3': 'audio',
  '.wav': 'audio',
  '.ogg': 'audio',
  '.opus': 'audio',
  '.m4a': 'audio',
  '.flac': 'audio',
  '.mp4': 'video',
  '.webm': 'video',
  '.mov': 'video',
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.gif': 'image',
  '.webp': 'image',
  '.avif': 'image',
  '.svg': 'image',
};

export function mediaOf(name: string): ItemMedia {
  return MEDIA[extname(name).toLowerCase()] ?? 'text';
}

function needPerson(person: string | undefined): string {
  if (person === undefined || !PERSON_RE.test(person)) {
    throw new LaunchwrightError('lab.review.person', 'A blind question needs ?person=<name>: letters, digits, _ and -, 40 at most.', { context: { status: 400 } });
  }
  return person;
}

/** The items of `subject` with their sides. A blind question needs `person` and records the orders in `key.json`. */
export async function reviewItems(root: string, subject: AnswerSubject, person?: string): Promise<ReviewItem[]> {
  const blind = subject.ask?.blind === true;
  const who = blind ? needPerson(person) : undefined;
  const key = blind ? await readKey(experimentDir(root, subject.slug)) : {};
  const orders: Record<string, string[]> = {};
  const items: ReviewItem[] = [];
  for (const id of await answerItems(root, subject)) {
    const files = await itemFiles(root, subject, id);
    if (who === undefined) {
      items.push({ id, sides: [...files].map(([variant, name]) => ({ side: variant, url: `/lab/files/lab/${subject.slug}/items/${id}/${name}`, media: mediaOf(name) })) });
      continue;
    }
    const order = blindOrder(key, subject.slug, who, id, [...files.keys()]);
    orders[id] = order;
    const query = `?person=${encodeURIComponent(who)}`;
    items.push({
      id,
      sides: order.map((variant, i) => ({ side: sideName(i), url: `/lab/api/experiments/${subject.slug}/media/${id}/${sideName(i)}${query}`, media: mediaOf(files.get(variant) as string) })),
    });
  }
  if (who !== undefined) await recordOrders(experimentDir(root, subject.slug), who, orders);
  return items;
}

/** The repository path of the file that `side` shows to `person`: a variant id, or a blind side letter. */
export async function sideFile(root: string, subject: AnswerSubject, item: string, side: string, person?: string): Promise<string> {
  const files = await itemFiles(root, subject, item);
  let variant = side;
  if (subject.ask?.blind === true) {
    const order = blindOrder(await readKey(experimentDir(root, subject.slug)), subject.slug, needPerson(person), item, [...files.keys()]);
    variant = sideVariant(order, side) ?? '';
  }
  const name = files.get(variant);
  if (name === undefined) throw new LaunchwrightError('lab.review.side', `Item ${item} of ${subject.slug} has no side ${side}.`, { context: { status: 404, item, side } });
  return `lab/${subject.slug}/items/${item}/${name}`;
}
