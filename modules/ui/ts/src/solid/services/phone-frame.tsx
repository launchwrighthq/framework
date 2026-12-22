/** @jsxImportSource solid-js */
import { createEffect, createSignal, onCleanup, Show, type JSX } from 'solid-js';
import { PHONE_BEZEL, PHONE_MIN_SCALE, watchFrameScale } from '../../services/frame-scale.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/phone-frame.css';

export interface PhoneFrameProps {
  /** The width of the screen in CSS pixels. Default 390. */
  width?: number | undefined;
  /** The height of the screen in CSS pixels. Default 844. */
  height?: number | undefined;
  /** False leaves out the camera pill, which covers the top of the screen. Default true. */
  island?: boolean | undefined;
  children?: JSX.Element;
  class?: string | undefined;
}

/** A phone drawn around its children, which lay out at the size of its screen. The phone shrinks to its column. */
export function PhoneFrame(props: PhoneFrameProps): JSX.Element {
  const k = useKitClass('phone-frame');
  let column: HTMLDivElement | undefined;
  const [scale, setScale] = createSignal(1);
  const width = (): number => props.width ?? 390;
  const height = (): number => props.height ?? 844;
  const outerWidth = (): number => width() + 2 * PHONE_BEZEL;
  const outerHeight = (): number => height() + 2 * PHONE_BEZEL;
  createEffect(() => {
    if (column) onCleanup(watchFrameScale(column, { width: outerWidth(), min: PHONE_MIN_SCALE }, setScale));
  });
  return (
    <div ref={column} class={cx(k('root'), props.class)}>
      <div class={k('stage')} style={{ width: `${outerWidth() * scale()}px`, height: `${outerHeight() * scale()}px` }}>
        <div class={k('device')} style={{ width: `${outerWidth()}px`, height: `${outerHeight()}px`, transform: `scale(${scale()})` }}>
          <div class={k('screen')} style={{ width: `${width()}px`, height: `${height()}px` }}>
            {props.children}
          </div>
          <Show when={props.island !== false}>
            <span class={k('island')} aria-hidden="true" />
          </Show>
          <span class={k('home')} aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}
