// Opens per day since the note was written, so a new note can rise before it has many opens.
import { ageDays, ranked, type RankingInput } from '../ranking.mts';

export function transform(input: RankingInput) {
  const notes = input['notes.json'];
  const score = (n: (typeof notes)[number]): number => n.opens / ageDays(n.createdAt, notes);
  return ranked([...notes].sort((a, b) => score(b) - score(a)));
}
