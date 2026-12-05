// The framework lints with the rules that `lw new` gives every project (skeleton/eslint.config.mjs),
// which include the lw-test rules of the testing module.
import { readFileSync } from 'node:fs';
import { lwPlugin } from '@launchwrighthq/testing/eslint';
import project from './skeleton/eslint.config.mjs';

// The public methods of the framework take option objects in place of boolean switches. The
// allow list holds the switches that still exist.
const switches = readFileSync(new URL('./tools/fixtures/boolean-switches/allowed.txt', import.meta.url), 'utf8')
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line !== '' && !line.startsWith('#'));

export default [
  { ignores: ['docs/**'] },
  ...project,
  {
    name: 'framework/no-boolean-switch',
    files: ['modules/*/ts/src/**/*.{mts,ts,tsx}', 'cli/src/**/*.{mts,ts,tsx}'],
    plugins: { lw: lwPlugin },
    rules: { 'lw/no-boolean-switch': ['error', { allow: switches }] },
  },
];
