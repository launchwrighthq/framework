/** @jsxImportSource react */
import { type ReactNode, useEffect, useRef } from 'react';
import { SwapMachine } from '../../services/machines/swap.mts';
import { cx, useKitClass } from './context.tsx';
import { useKitMachine } from './machine.mts';
import '../../services/kit-css/content-swap.css';

export interface ContentSwapProps {
  /** Names the content. A new key starts a swap. */
  swapKey: string;
  /** Draws the content of `key`. It still gets the old key while the old content fades out. */
  children: (key: string) => ReactNode;
  /** False while the content of `swapKey` loads. Default true. */
  ready?: boolean | undefined;
  /** Stands in while the content loads. It gets the height of the old content in pixels, null on the first load. */
  placeholder?: ((heightPx: number | null) => ReactNode) | undefined;
  className?: string | undefined;
}

/** Swaps its content in place: the box keeps its height until the new content shows, so the page moves once. */
export function ContentSwap({ swapKey, children, ready = true, placeholder, className }: ContentSwapProps): ReactNode {
  const k = useKitClass('content-swap');
  const box = useRef<HTMLDivElement>(null);
  const m = useKitMachine(undefined, () => new SwapMachine({ key: swapKey, ready }));
  useEffect(() => {
    m.start();
    return () => m.stop();
  }, [m]);
  useEffect(() => m.to({ key: swapKey, ready }, () => box.current?.getBoundingClientRect().height ?? 0), [m, swapKey, ready]);
  const { phase, shown, held } = m.state();
  return (
    <div ref={box} className={cx(k('root'), className)} data-swap={phase} aria-busy={phase === 'hold' ? 'true' : undefined} style={held === null ? undefined : { minHeight: held }}>
      {phase === 'hold' ? (
        <div className={k('placeholder')}>{placeholder?.(held)}</div>
      ) : (
        <div key={shown} className={k('content')}>
          {children(shown)}
        </div>
      )}
    </div>
  );
}
