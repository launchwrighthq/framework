// The note opened most often first.
import { ranked, type RankingInput } from '../ranking.mts';

export function transform(input: RankingInput) {
  return ranked([...input['notes.json']].sort((a, b) => b.opens - a.opens));
}
