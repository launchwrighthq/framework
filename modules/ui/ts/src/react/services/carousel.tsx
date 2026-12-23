/** @jsxImportSource react */
import ChevronLeft from 'lucide-react/icons/chevron-left';
import ChevronRight from 'lucide-react/icons/chevron-right';
import Pause from 'lucide-react/icons/pause';
import Play from 'lucide-react/icons/play';
import { type KeyboardEvent, type ReactNode, useEffect, useRef } from 'react';
import { bindCarousel, keyStep } from '../../services/carousel-track.mts';
import { CarouselMachine } from '../../services/machines/carousel.mts';
import { cx, useKitClass, useKitText } from './context.tsx';
import { useKitMachine } from './machine.mts';
import { PageIndicator } from './page-indicator.tsx';
import '../../services/kit-css/carousel.css';

export interface CarouselProps {
  /** The name of the carousel for assistive technology. */
  label: string;
  count: number;
  /** Draws the slide `index`. Every slide is in the page, so the box has its height from the server on. */
  renderSlide: (index: number) => ReactNode;
  /** The slide on screen when the parent owns it, from 0. */
  index?: number | undefined;
  defaultIndex?: number | undefined;
  onChange?: ((index: number) => void) | undefined;
  /** The time of one slide in milliseconds. Without it the slides turn only by hand. */
  autoplayMs?: number | undefined;
  /** Default `dots`. */
  indicator?: 'dots' | 'bars' | 'none' | undefined;
  /** The previous and the next button, for a pointer that hovers. Default true. */
  arrows?: boolean | undefined;
  /** `art` draws the controls over the slides, `ground` under them. Default `art`. */
  tone?: 'art' | 'ground' | undefined;
  /** The name of one slide. Default "2 of 5". */
  slideLabel?: ((index: number) => string) | undefined;
  className?: string | undefined;
}

/**
 * One slide at a time: by finger, mouse drag, arrow key, button and time. The time stands still under
 * the pointer, on the keyboard focus, on a hidden page and off the screen. Reduced motion starts it paused.
 */
export function Carousel(props: CarouselProps): ReactNode {
  const { label, count, renderSlide, index, autoplayMs, indicator = 'dots', arrows = true, tone = 'art', slideLabel, className } = props;
  const k = useKitClass('carousel');
  const text = useKitText();
  const root = useRef<HTMLElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const m = useKitMachine(props, (p) => new CarouselMachine(p));
  useEffect(() => (root.current && track.current ? bindCarousel(root.current, track.current, m) : undefined), [m]);
  useEffect(() => m.sync(), [m, count, index, autoplayMs]);

  const { index: current, playing, held } = m.state();
  const many = count > 1;
  const name = slideLabel ?? ((i: number) => text.placeOf(i + 1, count));
  const onKeyDown = (event: KeyboardEvent): void => {
    const by = keyStep(event);
    if (by === 0) return;
    event.preventDefault();
    m.step(by);
  };
  const arrow = (side: 'start' | 'end'): ReactNode => (
    <button type="button" className={k('arrow')} data-side={side} aria-label={side === 'start' ? text.previous : text.next} onClick={() => m.step(side === 'start' ? -1 : 1)}>
      {side === 'start' ? <ChevronLeft aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
    </button>
  );
  return (
    <section ref={root} aria-roledescription={text.carousel} aria-label={label} className={cx(k('root', tone, indicator === 'bars' && 'bars'), className)}>
      <div className={k('stage')}>
        <div ref={track} role="group" aria-label={label} className={k('track')} tabIndex={many ? 0 : undefined} aria-live={playing && !held ? 'off' : 'polite'} onKeyDown={onKeyDown}>
          {Array.from({ length: count }, (_, i) => (
            <div key={i} role="group" aria-roledescription={text.slide} aria-label={name(i)} className={k('slide')} inert={i !== current}>
              {renderSlide(i)}
            </div>
          ))}
        </div>
        {many && arrows ? arrow('start') : null}
        {many && arrows ? arrow('end') : null}
      </div>
      {many && (indicator !== 'none' || autoplayMs !== undefined) ? (
        <div className={k('controls')}>
          {autoplayMs === undefined ? null : (
            <button type="button" className={k('play')} aria-label={playing ? text.pause : text.play} onClick={m.toggle}>
              {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
            </button>
          )}
          {indicator === 'none' ? null : (
            <PageIndicator count={count} index={current} onSelect={m.go} label={label} pageLabel={name} look={indicator} tone={tone} timer={indicator === 'bars' && autoplayMs !== undefined && playing ? { ms: autoplayMs, paused: held } : undefined} />
          )}
        </div>
      ) : null}
    </section>
  );
}
