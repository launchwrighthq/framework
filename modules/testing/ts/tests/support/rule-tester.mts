import { RuleTester } from 'eslint';
import { afterAll, describe, it } from 'vitest';

Object.assign(RuleTester, { afterAll, describe, it });

/** A RuleTester for module syntax, the parser setting every rule test shares. */
export function ruleTester(): RuleTester {
  return new RuleTester({ languageOptions: { ecmaVersion: 2024, sourceType: 'module' } });
}
