// The zoom of the kit world map: a scale and the centre of the view in map units. The view always
// stays inside the map, so a zoomed map never shows an empty band at an edge.
import { WORLD_MAP_HEIGHT, WORLD_MAP_WIDTH } from './world-map-size.mts';

export interface MapView {
  /** 1 shows the whole map. */
  k: number;
  x: number;
  y: number;
}

export const WHOLE_MAP: MapView = { k: 1, x: WORLD_MAP_WIDTH / 2, y: WORLD_MAP_HEIGHT / 2 };
export const MAX_ZOOM = 8;
/** One press of the zoom in or zoom out button. */
export const ZOOM_STEP = 1.5;

const within = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** The view with its scale from 1 to `MAX_ZOOM` and its edges inside the map. */
export function clampView(view: MapView): MapView {
  const k = within(view.k, 1, MAX_ZOOM);
  const halfWidth = WORLD_MAP_WIDTH / (2 * k);
  const halfHeight = WORLD_MAP_HEIGHT / (2 * k);
  return { k, x: within(view.x, halfWidth, WORLD_MAP_WIDTH - halfWidth), y: within(view.y, halfHeight, WORLD_MAP_HEIGHT - halfHeight) };
}

/** The view scaled by `factor` about its centre. */
export function zoomView(view: MapView, factor: number): MapView {
  return clampView({ ...view, k: view.k * factor });
}

/** The view moved by `dx`, `dy` in map units. */
export function panView(view: MapView, dx: number, dy: number): MapView {
  return clampView({ ...view, x: view.x + dx, y: view.y + dy });
}

/** The SVG `viewBox` of the view. */
export function viewBoxOf(view: MapView): string {
  const width = WORLD_MAP_WIDTH / view.k;
  const height = WORLD_MAP_HEIGHT / view.k;
  return `${view.x - width / 2} ${view.y - height / 2} ${width} ${height}`;
}
