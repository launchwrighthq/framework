import rule from '../../../../src/eslint/services/no-math-random.mts';
import { ruleTester } from '../../../support/rule-tester.mts';

ruleTester().run('lw-test/no-math-random', rule, {
  valid: ['const next = seededRandom(7); next();', 'Math.floor(1.5);'],
  invalid: [
    {
      code: 'const x = Math.random();',
      errors: [{ message: 'use seededRandom() from @launchwrighthq/testing; the seed is the run seed (spec 2.9.5)' }],
    },
  ],
});
