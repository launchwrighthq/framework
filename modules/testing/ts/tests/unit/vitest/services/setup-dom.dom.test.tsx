// The DOM setup in a unit test: the waits count fake time with no call of the test, a wait lets
// a running import() finish, and a wait that fails says what it counted.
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

  it('lets a slow import() finish before the wait runs out of frames', async () => {
    let loaded = false;
    void import('../../../support/slow-chunk.mts').then((chunk) => {
      loaded = chunk.loaded;
    });
    await waitFor(() => expect(loaded).toBe(true));
  });

  it('says in the error of a failed wait that it counted fake time', async () => {
    const message = await waitFor(() => {
      throw new Error('the page still loads');
    }).then(
      () => 'the wait passed',
      (err: unknown) => (err as Error).message,
    );
    expect(message.split(FAKE_WAIT_HINT)).toEqual([expect.stringMatching(/^the page still loads\n\n/), '']);
  });
});
