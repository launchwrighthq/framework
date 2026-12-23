/** @jsxImportSource react */
// The kit world map, in its own chunk: a card loads the subpath `@launchwrighthq/console/world-map`
// with `lazy`. In the `shade` mode each country is shaded by the square root of its value, so one
// large country does not leave every other one the same pale shade. A country too small for the
// atlas gets a dot, sized and shaded on the same scale. The `bubbles` mode draws plain land, one
// bubble per country and the names of the countries that fit. Hovering shows the value and share.
// Before the first answer it draws the land as the kit map placeholder.
import { MapSkeleton } from '@launchwrighthq/ui/react';
import { type MouseEvent, type ReactNode, useState } from 'react';
import { COUNTRIES, SMALL } from './world-atlas.mts';
import { Bubbles, CountryLabels } from './world-map-bubbles.tsx';
import { WORLD_MAP_HEIGHT, WORLD_MAP_WIDTH } from './world-map-size.mts';
import { viewBoxOf, WHOLE_MAP } from './world-map-view.mts';
import { useMapZoom } from './world-map-zoom.tsx';
import './css/world-map.css';

/** The palest country with a value still reads as one against a country without. */
const MIN_OPACITY = 0.25;
const EMPTY_OPACITY = 0.14;
/** The dot radius of a small country in map units (960 wide): the least value and the largest. */
const DOT_MIN = 2.5;
const DOT_MAX = 7;
const LAND = COUNTRIES.map((c) => c.d);
const REGION = /^[A-Z]{2}$/;
const regions = new Intl.DisplayNames(['en'], { type: 'region' });

export interface WorldMapProps {
  /** The value per ISO 3166 alpha-2 code. */
  values: ReadonlyMap<string, number>;
  /** The name of the map for assistive technology. */
  label: string;
  /** What a value is, for the tooltip: "New users", "Online now", "Net revenue". */
  metric: string;
  formatValue: (value: number) => string;
  /** The name of a country in the tooltip. Default: its English name, `IR` gives "Iran". */
  countryName?: (alpha2: string) => string;
  /** The values are still out: the map draws its land as the kit map placeholder. */
  loading?: boolean;
  /** `shade` (the default) shades each country by its value. `bubbles` draws a bubble per country and the country names. */
  mode?: 'shade' | 'bubbles';
  /** Zoom in, zoom out and reset buttons at the top right. A drag pans the map while it is zoomed in. */
  zoom?: boolean;
}

/** The English name of an ISO 3166 alpha-2 code, else the code. */
export function regionName(code: string): string {
  return REGION.test(code) ? (regions.of(code) ?? code) : code;
}

/** The fill opacity of a value against the largest value, or the empty shade for a country without one. */
export function shade(value: number | undefined, max: number): number {
  if (value === undefined || value <= 0) return EMPTY_OPACITY;
  return MIN_OPACITY + (1 - MIN_OPACITY) * Math.sqrt(value / Math.max(1, max));
}

/** The dot radius of a small country, on the square root scale of `shade`. */
export function dotRadius(value: number, max: number): number {
  return DOT_MIN + (DOT_MAX - DOT_MIN) * Math.sqrt(Math.max(0, value) / Math.max(1, max));
}

interface LayerProps {
  values: ReadonlyMap<string, number>;
  hovered: string | null;
  onHover: (key: string | null) => void;
}

/** Each country shaded by its value, and a dot for each small country with a value. */
function ShadeLayer({ values, hovered, onHover }: LayerProps): ReactNode {
  const max = Math.max(1, ...values.values());
  // The larger dots first, so a small dot beside a large one stays on top.
  const dots = SMALL.flatMap((c) => {
    const v = values.get(c.alpha2);
    return v !== undefined && v > 0 ? [{ ...c, value: v }] : [];
  }).sort((a, b) => b.value - a.value);
  return (
    <>
      {COUNTRIES.map((c) => {
        const v = c.alpha2 === null ? undefined : values.get(c.alpha2);
        return (
          <path
            key={c.key}
            d={c.d}
            data-country={c.alpha2 ?? c.name}
            data-on={v !== undefined && v > 0 ? 'true' : undefined}
            data-hovered={hovered === c.key ? 'true' : undefined}
            fillOpacity={shade(v, max)}
            onMouseEnter={() => onHover(c.key)}
          />
        );
      })}
      {dots.map((c) => (
        <circle
          key={c.key}
          cx={c.x}
          cy={c.y}
          r={dotRadius(c.value, max)}
          data-country={c.alpha2}
          data-small="true"
          data-hovered={hovered === c.key ? 'true' : undefined}
          fillOpacity={shade(c.value, max)}
          onMouseEnter={() => onHover(c.key)}
        />
      ))}
    </>
  );
}

/** Plain land, the country names and a bubble per country with a value. */
function BubbleLayer({ values, hovered, onHover, k, countryName }: LayerProps & { k: number; countryName: (alpha2: string) => string }): ReactNode {
  return (
    <>
      {COUNTRIES.map((c) => (
        <path key={c.key} d={c.d} data-country={c.alpha2 ?? c.name} />
      ))}
      <CountryLabels values={values} k={k} countryName={countryName} />
      <Bubbles values={values} k={k} hovered={hovered} onHover={onHover} />
    </>
  );
}

export function WorldMap({ values, label, metric, formatValue, countryName = regionName, loading, mode = 'shade', zoom = false }: WorldMapProps): ReactNode {
  const [hovered, setHovered] = useState<string | null>(null);
  const [pointer, setPointer] = useState({ x: 0, y: 0 });
  const zoomer = useMapZoom();
  if (loading) return <MapSkeleton width={WORLD_MAP_WIDTH} height={WORLD_MAP_HEIGHT} paths={LAND} />;
  const view = zoom ? zoomer.view : WHOLE_MAP;
  const total = [...values.values()].reduce((n, v) => n + v, 0);
  const country = zoomer.dragging ? undefined : (COUNTRIES.find((c) => c.key === hovered) ?? SMALL.find((c) => c.key === hovered));
  const value = country?.alpha2 ? (values.get(country.alpha2) ?? 0) : 0;
  const follow = (event: MouseEvent<SVGSVGElement>): void => {
    const box = event.currentTarget.getBoundingClientRect();
    setPointer({ x: event.clientX - box.left, y: event.clientY - box.top });
  };
  const layer = { values, hovered, onHover: setHovered };
  return (
    <div className="lw-console-map" data-mode={mode} data-zoom={zoom ? view.k.toFixed(2) : undefined}>
      <svg viewBox={viewBoxOf(view)} role="img" aria-label={label} onMouseMove={follow} onMouseLeave={() => setHovered(null)} {...(zoom ? zoomer.drag : {})}>
        {mode === 'bubbles' ? <BubbleLayer {...layer} k={view.k} countryName={countryName} /> : <ShadeLayer {...layer} />}
      </svg>
      {country ? (
        <div className="lw-console-map-tip" aria-hidden="true" style={{ left: pointer.x + 12, top: pointer.y + 12 }}>
          <span className="lw-console-map-metric">{metric}</span>
          <span className="lw-console-map-tip-line">
            <span>{country.alpha2 ? countryName(country.alpha2) : country.name}</span>
            <strong>{formatValue(value)}</strong>
            {total > 0 ? <span>{`${((value / total) * 100).toFixed(1)}%`}</span> : null}
          </span>
        </div>
      ) : null}
      {zoom ? zoomer.buttons : null}
    </div>
  );
}

// `React.lazy` reads the default export.
export default WorldMap;
