// The DOM setup in a unit test: the waits count fake time with no call of the test, and a wait
// that fails names the rule for lazy chunks.
import { waitFor } from '@testing-library/dom';
import { describe, expect, it } from 'vitest';
import { FAKE_WAIT_HINT, FRAME_MS } from '../../../../src/vitest/services/setup-dom.mts';

describe('setup-dom', () => {
  it('ends a wait of a unit test by the frames of fake time', async () => {
    let fired = false;
    setTimeout(() => {
      fired = true;
    }, 30 * FRAME_MS);
    const start = Date.now();
    await waitFor(() => expect(fired).toBe(true));
    expect(Date.now() - start).toBe(30 * FRAME_MS);
  });

  it('names the lazy chunk rule in the error of a failed wait', async () => {
    const message = await waitFor(() => {
      throw new Error('the page still loads');
    }).then(
      () => 'the wait passed',
      (err: unknown) => (err as Error).message,
    );
    expect(message.split(FAKE_WAIT_HINT)).toEqual([expect.stringMatching(/^the page still loads\n\n/), '']);
  });
});
