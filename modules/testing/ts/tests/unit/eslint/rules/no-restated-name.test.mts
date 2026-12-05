import rule from '../../../../src/eslint/services/no-restated-name.mts';
import { ruleTester } from '../../../support/rule-tester.mts';

const restated = 'the comment repeats the test title: delete it, or say what the title cannot, such as a reason, a unit or a source (spec 2.14)';
const TITLE = 'refuses a port that another checkout holds';

ruleTester().run('lw-test/no-restated-name', rule, {
  valid: [
    `it('${TITLE}', () => {\n  // The lease file of the other checkout names the port.\n  expect(1).toBe(1);\n});`,
    `it('${TITLE}', () => {\n  expect(1).toBe(1);\n  // refuses a port\n});`,
    `it('${TITLE}', () => {\n  expect(1).toBe(1);\n});`,
    `it(name, () => {\n  // refuses a port\n  expect(1).toBe(1);\n});`,
    `it('${TITLE}', () => expect(1).toBe(1));`,
  ],
  invalid: [
    { code: `it('${TITLE}', () => {\n  // Refuses the port that another checkout holds.\n  expect(1).toBe(1);\n});`, errors: [{ message: restated, line: 2 }] },
    { code: `test('${TITLE}', async () => {\n  /* Test: it refuses a port */\n  // that another checkout holds\n  expect(1).toBe(1);\n});`, errors: [{ message: restated, line: 2 }] },
    { code: `it.each([1])('adds %s to the total', () => {\n  // adds to the total\n});`, errors: [{ message: restated, line: 2 }] },
  ],
});
