// The flags that the TS and the Python flag tests share, and the builder of `fixtures/flags/rollout.json`.
import { defineFlag, defineFlags, exportConfigDocument, flagBucket, flagOn } from '../../src/index.mts';

export const newRanking = defineFlag('feed.new_ranking', {
  default: true,
  rollout: { by: 'user', percent: 25 },
  summary: 'The new feed ranking for a quarter of the users',
});
export const billingBeta = defineFlag('billing.beta', { default: false, scope: 'tenant', summary: 'The billing beta' });
export const pilot = defineFlag('feed.pilot', { default: true, rollout: { allow: ['tenant-pilot', 'user-pro'] }, summary: 'The pilot feed' });

export const flagRegistry = defineFlags(newRanking, billingBeta, pilot);

/** 1000 subject ids: plain ids, tenant ids, and ids with non-ASCII characters (UTF-8 in the hash). */
export function subjects(): string[] {
  return Array.from({ length: 1000 }, (_, i) => (i % 50 === 3 ? `ünï-${i}-用户` : i % 10 === 7 ? `tenant-${i}` : `user-${i}`));
}

/**
 * The content of `fixtures/flags/rollout.json`: the bucket of each subject for `feed.new_ranking`, the answer of
 * a 25 % user rollout, and the config document of the flag registry.
 */
export function flagFixture(): unknown {
  const key = newRanking.key;
  const value = { enabled: true, rollout: { by: 'user' as const, percent: 25 } };
  return {
    key,
    percent: 25,
    subjects: subjects().map((id) => ({ id, bucket: flagBucket(key, id), on: flagOn(key, value, { userId: id }) })),
    document: exportConfigDocument(flagRegistry),
  };
}
