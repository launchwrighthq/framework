// The shipped order: the newest note first.
import { ranked, type RankingInput } from '../ranking.mts';

export function transform(input: RankingInput) {
  return ranked([...input['notes.json']].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
}
