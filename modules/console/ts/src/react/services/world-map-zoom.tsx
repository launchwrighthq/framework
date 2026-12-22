/** @jsxImportSource react */
// The zoom of the kit world map: the view state, a drag that pans a zoomed map, and the zoom in,
// zoom out and reset buttons.
import { Button } from '@launchwrighthq/ui/react';
import Minus from 'lucide-react/icons/minus';
import Plus from 'lucide-react/icons/plus';
import RotateCcw from 'lucide-react/icons/rotate-ccw';
import { type PointerEvent, type ReactNode, useRef, useState } from 'react';
import { type MapView, MAX_ZOOM, panView, WHOLE_MAP, ZOOM_STEP, zoomView } from './world-map-view.mts';
import { WORLD_MAP_WIDTH } from './world-map-size.mts';
import './css/world-map.css';

export interface MapZoom {
  view: MapView;
  /** True while a drag moves the map: the map hides its tooltip. */
  dragging: boolean;
  /** The pointer handlers of the map `svg`. */
  drag: {
    onPointerDown: (event: PointerEvent<SVGSVGElement>) => void;
    onPointerMove: (event: PointerEvent<SVGSVGElement>) => void;
    onPointerUp: (event: PointerEvent<SVGSVGElement>) => void;
  };
  buttons: ReactNode;
}

/** The view of a map with zoom buttons. A drag pans the map only when it is zoomed in. */
export function useMapZoom(): MapZoom {
  const [view, setView] = useState<MapView>(WHOLE_MAP);
  const [dragging, setDragging] = useState(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const onPointerDown = (event: PointerEvent<SVGSVGElement>): void => {
    if (view.k <= 1 || (event.pointerType === 'mouse' && event.button !== 0)) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    last.current = { x: event.clientX, y: event.clientY };
    setDragging(true);
  };
  const onPointerMove = (event: PointerEvent<SVGSVGElement>): void => {
    const from = last.current;
    if (from === null) return;
    // Map units per CSS pixel: the view box spans the width of the svg.
    const scale = WORLD_MAP_WIDTH / view.k / Math.max(1, event.currentTarget.getBoundingClientRect().width);
    last.current = { x: event.clientX, y: event.clientY };
    setView((now) => panView(now, (from.x - event.clientX) * scale, (from.y - event.clientY) * scale));
  };
  const onPointerUp = (): void => {
    last.current = null;
    setDragging(false);
  };
  const buttons = (
    <div className="lw-console-map-zoom">
      <Button variant="secondary" size="sm" aria-label="Zoom in" icon={<Plus aria-hidden="true" />} disabled={view.k >= MAX_ZOOM} onClick={() => setView((v) => zoomView(v, ZOOM_STEP))} />
      <Button variant="secondary" size="sm" aria-label="Zoom out" icon={<Minus aria-hidden="true" />} disabled={view.k <= 1} onClick={() => setView((v) => zoomView(v, 1 / ZOOM_STEP))} />
      <Button variant="secondary" size="sm" aria-label="Reset zoom" icon={<RotateCcw aria-hidden="true" />} disabled={view.k <= 1} onClick={() => setView(WHOLE_MAP)} />
    </div>
  );
  return { view, dragging, drag: { onPointerDown, onPointerMove, onPointerUp }, buttons };
}
