import rule from '../../../../src/eslint/services/max-each-rows.mts';
import { ruleTester } from '../../../support/rule-tester.mts';

const rows = (n: number) => `[${Array.from({ length: n }, (_, i) => i).join(', ')}]`;

ruleTester().run('lw-test/max-each-rows', rule, {
  valid: [
    `it.each(${rows(12)})('adds %s to the total', () => {});`,
    'it.each(table)("adds %s to the total", () => {});',
    `let table = ${rows(13)};\nit.each(table)('adds %s to the total', () => {});`,
    `it.each([...${rows(13)}])('adds %s to the total', () => {});`,
    'it.each`\n  a | b\n  ${1} | ${2}\n`(\'adds $a to $b\', () => {});',
  ],
  invalid: [
    {
      code: `it.each(${rows(13)})('adds %s to the total', () => {});`,
      errors: [{ message: 'use sweep(cases, fn) from @launchwrighthq/testing for a table of more than 12 rows; this table has 13 (spec 2.14)' }],
    },
    {
      code: `const table = ${rows(13)};\ndescribe('Total', () => {\n  it.each(table)('adds %s to the total', () => {});\n});`,
      errors: [{ message: 'use sweep(cases, fn) from @launchwrighthq/testing for a table of more than 12 rows; this table has 13 (spec 2.14)' }],
    },
    {
      code: `it.for(${rows(13)})('adds %s to the total', () => {});`,
      errors: [{ message: 'use sweep(cases, fn) from @launchwrighthq/testing for a table of more than 12 rows; this table has 13 (spec 2.14)' }],
    },
    {
      code: `it.each\`\n  n\n${Array.from({ length: 13 }, (_, i) => `  \${${i}}`).join('\n')}\n\`('adds $n to the total', () => {});`,
      errors: [{ message: 'use sweep(cases, fn) from @launchwrighthq/testing for a table of more than 12 rows; this table has 13 (spec 2.14)' }],
    },
    {
      code: `describe.each(${rows(3)})('x %s', () => {});`,
      options: [{ max: 2 }],
      errors: [{ message: 'use sweep(cases, fn) from @launchwrighthq/testing for a table of more than 2 rows; this table has 3 (spec 2.14)' }],
    },
  ],
});
