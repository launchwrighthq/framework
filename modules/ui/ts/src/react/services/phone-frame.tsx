/** @jsxImportSource react */
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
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
  children?: ReactNode;
  className?: string | undefined;
}

/** A phone drawn around its children, which lay out at the size of its screen. The phone shrinks to its column. */
export function PhoneFrame({ width = 390, height = 844, island, children, className }: PhoneFrameProps): ReactNode {
  const k = useKitClass('phone-frame');
  const column = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const outerWidth = width + 2 * PHONE_BEZEL;
  const outerHeight = height + 2 * PHONE_BEZEL;
  useLayoutEffect(() => (column.current ? watchFrameScale(column.current, { width: outerWidth, min: PHONE_MIN_SCALE }, setScale) : undefined), [outerWidth]);
  return (
    <div ref={column} className={cx(k('root'), className)}>
      <div className={k('stage')} style={{ width: `${outerWidth * scale}px`, height: `${outerHeight * scale}px` }}>
        <div className={k('device')} style={{ width: `${outerWidth}px`, height: `${outerHeight}px`, transform: `scale(${scale})` }}>
          <div className={k('screen')} style={{ width: `${width}px`, height: `${height}px` }}>
            {children}
          </div>
          {island === false ? null : <span className={k('island')} aria-hidden="true" />}
          <span className={k('home')} aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}
