import { describe, expect, it } from 'vitest';
import {
  advanceAxisLock,
  advanceDrag,
  advanceDragScroll,
  AXIS_THRESHOLD_PX,
  BACK_EDGE_PX,
  backCommits,
  backProgress,
  beginAxisLock,
  beginBackSwipe,
  beginDrag,
  beginDragScroll,
  beginEdgeDismiss,
  beginPull,
  type DirectedDrag,
  dragScrollRest,
  PULL_COMMIT_PX,
  PULL_MAX_PX,
  pullCommits,
  pullOffset,
  pullProgress,
  releaseCommits,
  startsAtEdge,
  staysPressed,
} from '../../../../src/services/gestures/index.mts';
import { dismissShift } from '../../../../src/services/gestures/edge-dismiss.mts';

const WIDTH = 400;
const ltr = { width: WIDTH };
const rtl = { width: WIDTH, rtl: true };
const at = (x: number, y: number, time = 0) => ({ x, y, time });

/** Moves `drag` over the points, `ms` apart. */
function run(drag: DirectedDrag | null, points: ReadonlyArray<readonly [number, number]>, ms = 100): DirectedDrag {
  if (drag === null) throw new Error('the press started no drag');
  return points.reduce((now, [x, y], index) => advanceDrag(now, at(x, y, (index + 1) * ms)), drag);
}

describe('advanceAxisLock', () => {
  it('waits for the threshold, then keeps the axis for the rest of the drag', () => {
    const start = beginAxisLock(at(100, 100));
    expect(advanceAxisLock(start, at(100 + AXIS_THRESHOLD_PX - 1, 100)).axis).toBe('undecided');
    const locked = advanceAxisLock(start, at(100 + AXIS_THRESHOLD_PX, 100));
    expect(locked.axis).toBe('horizontal');
    expect(advanceAxisLock(locked, at(100, 400))).toBe(locked);
  });

  it('counts a diagonal as a vertical scroll', () => {
    expect(advanceAxisLock(beginAxisLock(at(100, 100)), at(120, 120)).axis).toBe('vertical');
  });

  it('cedes a sideways drag from the leading edge to the back swipe, on the right side in a right-to-left page', () => {
    const axisFrom = (x: number, to: number, surface: typeof ltr) => advanceAxisLock(beginAxisLock(at(x, 0), surface), at(to, 0)).axis;
    expect([axisFrom(BACK_EDGE_PX, 90, ltr), axisFrom(WIDTH - 5, 300, ltr)]).toEqual(['ceded', 'horizontal']);
    expect([axisFrom(BACK_EDGE_PX, 90, rtl), axisFrom(WIDTH - 5, 300, rtl)]).toEqual(['horizontal', 'ceded']);
  });
});

describe('beginBackSwipe', () => {
  it('starts in the leading edge band only', () => {
    expect([startsAtEdge(at(10, 0), ltr), startsAtEdge(at(10, 0), rtl)]).toEqual([true, false]);
    expect(beginBackSwipe(at(60, 0), ltr)).toBeNull();
    expect(beginBackSwipe(at(WIDTH - 10, 0), rtl)?.direction).toBe('left');
  });

  it('commits past a third of the width, in both reading directions', () => {
    const right = run(beginBackSwipe(at(4, 0), ltr), [[20, 0], [120, 0], [220, 0]]);
    expect([backProgress(right, WIDTH), backCommits(right, WIDTH)]).toEqual([0.5, true]);
    const left = run(beginBackSwipe(at(396, 0), rtl), [[380, 0], [280, 0], [180, 0]]);
    expect([backProgress(left, WIDTH), backCommits(left, WIDTH)]).toEqual([0.5, true]);
  });

  it('refuses a drag that starts as a scroll, also when it turns later', () => {
    const drag = run(beginBackSwipe(at(4, 0), ltr), [[6, 40], [300, 40]]);
    expect([drag.phase, backCommits(drag, WIDTH)]).toEqual(['refused', false]);
  });
});

describe('releaseCommits', () => {
  it('lets a flick commit with less travel than a slow drag', () => {
    const points = [[0, 20], [0, 60], [0, 90]] as const;
    expect(releaseCommits(run(beginDrag(at(0, 0), 'down'), points, 100), 140)).toBe(false);
    expect(releaseCommits(run(beginDrag(at(0, 0), 'down'), points, 16), 140)).toBe(true);
  });

  it('never commits a drag that went back to its start', () => {
    expect(releaseCommits(run(beginDrag(at(0, 0), 'down'), [[0, 20], [0, 200], [0, 10]], 16), 140)).toBe(false);
  });
});

describe('beginEdgeDismiss', () => {
  it('gives the edge band to the back swipe, and the rest of the panel to its own direction', () => {
    const press = { ...ltr, towards: 'down', grabbed: true } as const;
    expect(beginEdgeDismiss(at(5, 300), press)?.direction).toBe('right');
    expect(beginEdgeDismiss(at(200, 300), press)?.direction).toBe('down');
    expect(beginEdgeDismiss(at(395, 300), { ...press, rtl: true })?.direction).toBe('left');
  });

  it('moves nothing for a press on content that scrolls, or on a panel with no edge', () => {
    expect(beginEdgeDismiss(at(200, 300), { ...ltr, towards: 'down', grabbed: false })).toBeNull();
    expect(beginEdgeDismiss(at(200, 300), { ...ltr, towards: null, grabbed: true })).toBeNull();
  });

  it('writes the shift with the sign of the screen direction', () => {
    expect([dismissShift('left', 12), dismissShift('right', 12), dismissShift('up', 12), dismissShift('down', 12)]).toEqual(['-12px 0px', '12px 0px', '0px -12px', '0px 12px']);
  });
});

describe('beginPull', () => {
  it('refreshes at the commit way and stops the indicator at its maximum', () => {
    const half = run(beginPull(at(200, 0), ltr), [[200, 10], [200, 10 + PULL_COMMIT_PX / 2]]);
    expect([pullProgress(half), pullCommits(half)]).toEqual([0.5, false]);
    const far = run(half, [[200, 400]]);
    expect([pullOffset(far), pullProgress(far), pullCommits(far)]).toEqual([PULL_MAX_PX, 1, true]);
  });

  it('leaves the edge band to the back swipe', () => {
    expect([beginPull(at(5, 0), ltr), beginPull(at(395, 0), rtl)]).toEqual([null, null]);
  });
});

describe('advanceDragScroll', () => {
  it('moves the content with the pointer, also in a row that counts scrollLeft down from 0', () => {
    const from = (scrollLeft: number) => advanceDragScroll(beginDragScroll(at(200, 0), scrollLeft), at(150, 0, 100));
    expect([from(100).left, from(-100).left]).toEqual([150, -50]);
  });

  it('comes to rest past the release point after a quick drag', () => {
    const drag = advanceDragScroll(beginDragScroll(at(200, 0), 0), at(100, 0, 20));
    expect(dragScrollRest(drag)).toBeGreaterThan(drag.left);
  });
});

describe('staysPressed', () => {
  it('forgives a small move of the finger and no more', () => {
    expect([staysPressed(at(0, 0), at(6, 8)), staysPressed(at(0, 0), at(8, 8))]).toEqual([true, false]);
  });
});
