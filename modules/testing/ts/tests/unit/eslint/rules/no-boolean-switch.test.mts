import { join } from 'node:path';
import rule from '../../../../src/eslint/services/no-boolean-switch.mts';
import { ruleTester } from '../../../support/rule-tester.mts';

const message = (param: string, name: string): string =>
  `The boolean switch ${param} of ${name}: take an option object such as { ${param}: true } in place of a boolean parameter.`;

ruleTester().run('lw/no-boolean-switch', rule, {
  valid: [
    'export function lease(identity, opts = {}) {}',
    'export function setActive(on = true) {}',
    'function lease(identity, sticky = true) {}',
    'export class Book { #make(identity, sticky = true) {} }',
    'class Book { make(identity, sticky = true) {} }',
    { code: 'export function lease(identity, sticky = true) {}', filename: join(process.cwd(), 'src', 'leases.mts'), options: [{ allow: ['src/leases.mts lease(sticky)'] }] },
  ],
  invalid: [
    { code: 'export function lease(identity, sticky = true) {}', errors: [{ message: message('sticky', 'lease') }] },
    { code: 'export class Book { make(identity, sticky = false, proxy) {} }', errors: [{ message: message('sticky', 'Book.make') }] },
    { code: 'export default class Book { make(identity, sticky = false) {} }', errors: [{ message: message('sticky', 'Book.make') }] },
  ],
});
