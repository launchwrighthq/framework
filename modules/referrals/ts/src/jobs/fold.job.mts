// The fold task. The provider runs it every `referrals.rewards.foldEveryMs` (2 s by default) on the
// interval runner of `queue`. Each run holds leader lock `referrals.fold`, so one replica folds.
import type { Container } from '@launchwrighthq/kernel';
import type { IntervalWork } from '@launchwrighthq/queue';
import { REWARD_FOLDER } from '../tokens.mts';

/** The name of the task and of its leader lock. */
export const FOLD_TASK = 'referrals.fold';

/** The work of one run: every unfolded reward goes into the totals. */
export function foldTask(container: Pick<Container, 'get'>): IntervalWork {
  return async () => {
    await container.get(REWARD_FOLDER).fold();
  };
}
