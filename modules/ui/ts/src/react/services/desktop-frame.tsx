/** @jsxImportSource react */
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { watchFrameScale } from '../../services/frame-scale.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/desktop-frame.css';

export interface DesktopFrameProps {
  /** The width of the page in CSS pixels. Default 1280. */
  width?: number | undefined;
  /** The height of the page in CSS pixels. Default 800. */
  height?: number | undefined;
  children?: ReactNode;
  className?: string | undefined;
}

/** A browser window drawn around its children, which lay out at the size of its page. The page shrinks to its column. */
export function DesktopFrame({ width = 1280, height = 800, children, className }: DesktopFrameProps): ReactNode {
  const k = useKitClass('desktop-frame');
  const stage = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => (stage.current ? watchFrameScale(stage.current, { width }, setScale) : undefined), [width]);
  return (
    <div className={cx(k('root'), className)} style={{ maxWidth: `${width + 2}px` }}>
      <div className={k('bar')} aria-hidden="true">
        <span className={k('dot')} />
        <span className={k('dot')} />
        <span className={k('dot')} />
      </div>
      <div ref={stage} className={k('stage')} style={{ height: `${height * scale}px` }}>
        <div className={k('screen')} style={{ width: `${width}px`, height: `${height}px`, transform: `scale(${scale})` }}>
          {children}
        </div>
      </div>
    </div>
  );
}
