/** @jsxImportSource react */
// The world map of the Geo card, in its own chunk: the card loads it with `lazy`. Each country is
// shaded by the square root of its value, so one large country does not leave every other one
// the same pale shade. A country too small for the atlas gets a dot, sized and shaded on the same
// scale. Hovering a country shows its value and share; the list beside the map carries the same
// figures for a reader. Before the first answer it draws the land as the kit map placeholder.
import { MapSkeleton } from '@launchwrighthq/ui/react';
import { type MouseEvent, type ReactNode, useState } from 'react';
import { COUNTRIES, SMALL } from './atlas.mts';
import { countryLabel } from './labels.mts';
import { MAP_HEIGHT, MAP_WIDTH } from './map-size.mts';

/** The palest country with a value still reads as one against a country without. */
const MIN_OPACITY = 0.25;
const EMPTY_OPACITY = 0.14;
/** The dot radius of a small country in map units (960 wide): the least value and the largest. */
const DOT_MIN = 2.5;
const DOT_MAX = 7;
const LAND = COUNTRIES.map((c) => c.d);

export interface WorldMapProps {
  /** The value per ISO 3166 alpha-2 code. */
  values: ReadonlyMap<string, number>;
  /** The name of the map for assistive technology. */
  label: string;
  /** What a value is, for the tooltip: "New users", "Paying", "Net revenue". */
  metric: string;
  formatValue: (value: number) => string;
  /** The values are still out: the map draws its land as the kit map placeholder. */
  loading?: boolean;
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

export default function WorldMap({ values, label, metric, formatValue, loading }: WorldMapProps): ReactNode {
  const [hovered, setHovered] = useState<string | null>(null);
  const [pointer, setPointer] = useState({ x: 0, y: 0 });
  if (loading) return <MapSkeleton width={MAP_WIDTH} height={MAP_HEIGHT} paths={LAND} />;
  const max = Math.max(1, ...values.values());
  const total = [...values.values()].reduce((n, v) => n + v, 0);
  const country = COUNTRIES.find((c) => c.key === hovered) ?? SMALL.find((c) => c.key === hovered);
  // The larger dots first, so a small dot beside a large one stays on top.
  const dots = SMALL.flatMap((c) => {
    const v = values.get(c.alpha2);
    return v !== undefined && v > 0 ? [{ ...c, value: v }] : [];
  }).sort((a, b) => b.value - a.value);
  const value = country?.alpha2 ? (values.get(country.alpha2) ?? 0) : 0;
  const follow = (event: MouseEvent<SVGSVGElement>): void => {
    const box = event.currentTarget.getBoundingClientRect();
    setPointer({ x: event.clientX - box.left, y: event.clientY - box.top });
  };
  return (
    <div className="lw-audience-map">
      <svg viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`} role="img" aria-label={label} onMouseMove={follow} onMouseLeave={() => setHovered(null)}>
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
              onMouseEnter={() => setHovered(c.key)}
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
            onMouseEnter={() => setHovered(c.key)}
          />
        ))}
      </svg>
      {country ? (
        <div className="lw-audience-map-tip" aria-hidden="true" style={{ left: pointer.x + 12, top: pointer.y + 12 }}>
          <span className="lw-audience-overline">{metric}</span>
          <span className="lw-audience-map-tip-line">
            <span>{country.alpha2 ? countryLabel(country.alpha2) : country.name}</span>
            <strong>{formatValue(value)}</strong>
            {total > 0 ? <span>{`${((value / total) * 100).toFixed(1)}%`}</span> : null}
          </span>
        </div>
      ) : null}
    </div>
  );
}
