// The height report of a Kit frame, so that a parent page sizes its iframe to the content.
import { type FrameMessage, KIT_SOURCE } from '../../services/kit-protocol.mts';

/** Posts `measure()` now and on each resize of `observed`. Returns the stop. */
export function watchHeight(observed: Element, measure: () => number, post: (m: FrameMessage) => void): () => void {
  const report = (): void => post({ source: KIT_SOURCE, type: 'height', px: Math.ceil(measure()) });
  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(report);
  observer?.observe(observed);
  report();
  return () => observer?.disconnect();
}

function px(value: string): number {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : 0;
}

/** The page height that shows the whole stage of a single story: the stage and the body padding around it. */
export function stageHeight(stage: HTMLElement): number {
  const body = getComputedStyle(document.body);
  return stage.getBoundingClientRect().height + px(body.paddingTop) + px(body.paddingBottom);
}
