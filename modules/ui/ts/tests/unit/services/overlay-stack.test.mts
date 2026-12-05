import { afterEach, describe, expect, it } from 'vitest';
import { dismissOtherOverlays, hasOpenOverlay, isTopOverlay, openOverlayCount, subscribeOverlays, trackOverlay } from '../../../src/index.mts';

const stops: Array<() => void> = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

function open(log: string[], name: string, exclusive = false): () => void {
  const dismiss = (): void => {
    log.push(name);
  };
  stops.push(trackOverlay(dismiss, { exclusive }));
  return dismiss;
}

describe('trackOverlay', () => {
  it('reports an open overlay until its stop call runs', () => {
    expect(hasOpenOverlay()).toBe(false);
    const stop = trackOverlay(() => undefined);
    expect(hasOpenOverlay()).toBe(true);
    expect(openOverlayCount()).toBe(1);
    stop();
    expect(hasOpenOverlay()).toBe(false);
  });

  it('ignores a second stop call of one overlay', () => {
    const first = trackOverlay(() => undefined);
    stops.push(trackOverlay(() => undefined));
    first();
    first();
    expect(openOverlayCount()).toBe(1);
  });

  it('closes the other overlays before an exclusive one opens', () => {
    const log: string[] = [];
    open(log, 'menu');
    open(log, 'filter');
    open(log, 'checkout', true);
    expect(log).toEqual(['filter', 'menu']);
  });

  it('names the newest overlay as the top one', () => {
    const log: string[] = [];
    const lower = open(log, 'sheet');
    const upper = open(log, 'dialog');
    expect(isTopOverlay(upper)).toBe(true);
    expect(isTopOverlay(lower)).toBe(false);
  });

  it('closes every overlay except the own one on request', () => {
    const log: string[] = [];
    const own = open(log, 'own');
    open(log, 'other');
    dismissOtherOverlays(own);
    expect(log).toEqual(['other']);
  });

  it('notifies a subscriber on each open and close', () => {
    let calls = 0;
    const off = subscribeOverlays(() => (calls += 1));
    stops.push(off);
    const stop = trackOverlay(() => undefined);
    stop();
    expect(calls).toBe(2);
  });
});
