/** @jsxImportSource solid-js */
import { createEffect, createSignal, onCleanup, type JSX } from 'solid-js';
import { watchFrameScale } from '../../services/frame-scale.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/desktop-frame.css';

export interface DesktopFrameProps {
  /** The width of the page in CSS pixels. Default 1280. */
  width?: number | undefined;
  /** The height of the page in CSS pixels. Default 800. */
  height?: number | undefined;
  children?: JSX.Element;
  class?: string | undefined;
}

/** A browser window drawn around its children, which lay out at the size of its page. The page shrinks to its column. */
export function DesktopFrame(props: DesktopFrameProps): JSX.Element {
  const k = useKitClass('desktop-frame');
  let stage: HTMLDivElement | undefined;
  const [scale, setScale] = createSignal(1);
  const width = (): number => props.width ?? 1280;
  const height = (): number => props.height ?? 800;
  createEffect(() => {
    if (stage) onCleanup(watchFrameScale(stage, { width: width() }, setScale));
  });
  return (
    <div class={cx(k('root'), props.class)} style={{ 'max-width': `${width() + 2}px` }}>
      <div class={k('bar')} aria-hidden="true">
        <span class={k('dot')} />
        <span class={k('dot')} />
        <span class={k('dot')} />
      </div>
      <div ref={stage} class={k('stage')} style={{ height: `${height() * scale()}px` }}>
        <div class={k('screen')} style={{ width: `${width()}px`, height: `${height()}px`, transform: `scale(${scale()})` }}>
          {props.children}
        </div>
      </div>
    </div>
  );
}
