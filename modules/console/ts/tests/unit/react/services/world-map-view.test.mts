import { describe, expect, it } from 'vitest';
import { clampView, MAX_ZOOM, panView, viewBoxOf, WHOLE_MAP, zoomView } from '../../../../src/react/services/world-map-view.mts';
import { WORLD_MAP_HEIGHT, WORLD_MAP_WIDTH } from '../../../../src/react/services/world-map-size.mts';

describe('world map view', () => {
  it('shows the whole map at zoom 1', () => {
    expect(viewBoxOf(WHOLE_MAP)).toBe(`0 0 ${WORLD_MAP_WIDTH} ${WORLD_MAP_HEIGHT}`);
  });

  it('keeps the zoom between 1 and the deepest zoom', () => {
    expect(zoomView(WHOLE_MAP, 1 / 2).k).toBe(1);
    expect(zoomView(WHOLE_MAP, MAX_ZOOM * 2).k).toBe(MAX_ZOOM);
  });

  it('keeps a panned view inside the map', () => {
    const zoomed = zoomView(WHOLE_MAP, 2);
    expect(panView(zoomed, -10_000, 10_000)).toEqual({ k: 2, x: WORLD_MAP_WIDTH / 4, y: (WORLD_MAP_HEIGHT * 3) / 4 });
    expect(clampView({ k: 1, x: 0, y: 0 })).toEqual(WHOLE_MAP);
  });
});
