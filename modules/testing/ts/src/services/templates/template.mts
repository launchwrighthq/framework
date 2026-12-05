// The shape of a tier template. `lw make:test` renders it, and the lw-testing skill shows it as
// the skeleton of the tier. Every text holds `{{name}}` placeholders and no logic.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Tier } from '../tiers.mts';

/** The text of one language side of a tier. */
export interface LanguageTemplate {
  /** The test file path from the package folder (`ts/`, `py/` or an app folder). */
  path: string;
  /** The first line of the file, before the imports. Empty for TS. */
  header: string;
  /** Import lines that every test file of the tier has. `lw make:test` adds the source imports. */
  imports: string[];
  /** The text between the imports and the blocks. Empty for most tiers. */
  head: string;
  /** The test text: one block per export of the source, or one block for the file when `once` is true. */
  block: string;
  once: boolean;
}

export interface TierTemplate {
  tier: Tier;
  /** Where a test of this tier belongs and what it may use, one sentence for the skill. */
  when: string;
  ts: LanguageTemplate | null;
  py: LanguageTemplate | null;
}

/**
 * The placeholders of the templates:
 *
 * | Placeholder | Value |
 * |---|---|
 * | `{{mirror}}` | the source path under `src/` without its suffix, for example `services/keys` |
 * | `{{mirrorDir}}` | the folder part of `{{mirror}}` with a trailing `/`, or nothing |
 * | `{{suffix}}` | `.test.mts`, or `.dom.test.tsx` for a `.tsx` source |
 * | `{{stem}}` | the source file name without its suffix, for example `keys` |
 * | `{{subject}}` | one export of the source, for example `keyFor` |
 * | `{{snake}}` | the export in snake case, for example `key_for` |
 * | `{{arrange}}` | the line that builds the test app, or nothing when the module has no provider |
 * | `{{actual}}` | the value under test: `{ app, keyFor }` with an app, else `{ keyFor }` |
 * | `{{module}}` | the Python module of the source, for example `launchwright.gpu.services.placement` |
 * | `{{source}}` | the source path from the test file (TS) or from the package folder (Python) |
 * | `{{kind}}` | the driver kind, for example `transport` |
 * | `{{suite}}` | the contract suite, for example `transportContract` or `TRANSPORT_CONTRACT` |
 * | `{{driver}}` | the driver class of the source |
 * | `{{provider}}` | the live provider: the driver name, else the stem; `{{providerSnake}}` in snake case |
 */
export const PLACEHOLDER = /\{\{(\w+)\}\}/g;

/** Replaces each `{{name}}` of `text` with `values[name]`. */
export function fill(text: string, values: Record<string, string>): string {
  return text.replace(PLACEHOLDER, (whole, name: string) => {
    const value = values[name];
    if (value === undefined) throw new LaunchwrightError('testing.template', `The template placeholder ${whole} has no value.`, { context: { placeholder: name } });
    return value;
  });
}

/** The test app of a module test: the module providers and a fake clock (TS, unit and integration). */
export const TEST_APP = {
  imports: ["import { CLOCK, createApp } from '@launchwrighthq/kernel';", "import { fakeClock } from '@launchwrighthq/testing';"],
  head: [
    '/** The app of these tests: the module providers and a fake clock. Bind a fake driver with app.instance. */',
    'function testApp() {',
    '  const app = createApp({ providers: [{{providers}}], config: {} });',
    '  app.instance(CLOCK, fakeClock());',
    '  return app;',
    '}',
  ].join('\n'),
  arrange: '    const app = testApp();\n',
};
