// Test helpers of @launchwrighthq/llm, exported as "@launchwrighthq/llm/testing". They need no
// database; the helpers of the llm tables are in "@launchwrighthq/llm/store/testing".
import { describe, expect, it } from 'vitest';
import { PromptLibrary } from '../services/prompts.mts';

export { chatContract, CONTRACT_KEY, CONTRACT_MODEL, STATUS_CASES, TINY_PNG } from './contract.mts';
export { loadExchanges, type RecordedExchange, type Replay, type ReplayedRequest, replay } from './replay.mts';
export { FakeChatDriver, type FakeChatReply, markerFailure, sampleOf } from '../drivers/chat/fake.mts';
export { MemoryLedger } from '../services/ledger.mts';

/**
 * The format test of a prompt folder: one test per file that holds it to the format, and one per
 * call that loads it. A project adds `promptFileTests('apps/api/prompts')` to its test suite.
 * `only` limits the test to some files.
 */
export function promptFileTests(dir: string, only: (file: string) => boolean = () => true): void {
  const lib = new PromptLibrary(dir);
  const files = lib.files().filter(only);
  describe(`prompt folder ${dir}`, () => {
    it('holds prompt files', () => {
      expect(files.length).toBeGreaterThan(0);
    });
    for (const file of files) {
      it(`${file} follows the format`, () => {
        expect(lib.check(file)).toEqual([]);
      });
    }
    for (const name of lib.names().filter((n) => only(`${n}.prompt`))) {
      it(`${name} loads`, () => {
        expect(lib.load(name).hash).toMatch(/^[0-9a-f]{12}$/);
      });
    }
  });
}
