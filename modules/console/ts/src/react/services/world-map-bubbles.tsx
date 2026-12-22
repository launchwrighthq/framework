/** @jsxImportSource react */
// The bubble layer of the kit world map: one bubble per country with a value, at the centre of its
// largest landmass, and the names of the countries that fit at the current zoom.
import type { ReactNode } from 'react';
import { COUNTRIES, SMALL } from './world-atlas.mts';
import './css/world-map.css';

/** The bubble radius in map units (960 wide): the least value and the largest. */
const BUBBLE_MIN = 3;
const BUBBLE_MAX = 11;
/** The label size in map units at zoom 1, and the width of one character of it. */
const LABEL_SIZE = 10;
const LABEL_CHAR = 5.5;
const LABEL_ROOM = 8;
/** The space between a bubble and the name under it, in map units at zoom 1. */
const LABEL_GAP = 2;

interface Place {
  key: string;
  alpha2: string;
  x: number;
  y: number;
}

const PLACES: ReadonlyMap<string, Place> = new Map([
  ...SMALL.map((c) => [c.alpha2, { key: c.key, alpha2: c.alpha2, x: c.x, y: c.y }] as const),
  ...COUNTRIES.flatMap((c) => (c.alpha2 === null ? [] : [[c.alpha2, { key: c.key, alpha2: c.alpha2, x: c.centre[0], y: c.centre[1] }] as const])),
]);

/** The bubble radius of a value at zoom 1, by the square root of its part of the largest value. */
export function bubbleRadius(value: number, max: number): number {
  return BUBBLE_MIN + (BUBBLE_MAX - BUBBLE_MIN) * Math.sqrt(Math.max(0, value) / Math.max(1, max));
}

export interface BubbleLayerProps {
  values: ReadonlyMap<string, number>;
  /** The zoom of the view: a bubble grows by its square root on screen, a label keeps its size. */
  k: number;
  hovered: string | null;
  onHover: (key: string | null) => void;
  countryName: (alpha2: string) => string;
}

/** The bubbles, the largest first so a small bubble beside a large one stays on top. */
export function Bubbles({ values, k, hovered, onHover }: Omit<BubbleLayerProps, 'countryName'>): ReactNode {
  const max = Math.max(1, ...values.values());
  const placed = [...values.entries()].flatMap(([alpha2, value]) => {
    const place = PLACES.get(alpha2);
    return place === undefined || value <= 0 ? [] : [{ ...place, value }];
  });
  return placed
    .sort((a, b) => b.value - a.value)
    .map((b) => (
      <circle
        key={b.key}
        className="lw-console-map-bubble"
        cx={b.x}
        cy={b.y}
        r={bubbleRadius(b.value, max) / Math.sqrt(k)}
        data-country={b.alpha2}
        data-hovered={hovered === b.key ? 'true' : undefined}
        onMouseEnter={() => onHover(b.key)}
        onMouseLeave={() => onHover(null)}
      />
    ));
}

/**
 * The name of each country whose largest landmass is wider than its name at zoom `k`. The name of a
 * country with a bubble sits under the bubble, so the bubble never covers it.
 */
export function CountryLabels({ values, k, countryName }: Pick<BubbleLayerProps, 'values' | 'k' | 'countryName'>): ReactNode {
  const max = Math.max(1, ...values.values());
  return (
    <g className="lw-console-map-labels" aria-hidden="true" fontSize={LABEL_SIZE / k}>
      {COUNTRIES.flatMap((c) => {
        const name = c.alpha2 === null ? c.name : countryName(c.alpha2);
        if (c.span * k < name.length * LABEL_CHAR + LABEL_ROOM) return [];
        const value = c.alpha2 === null ? 0 : (values.get(c.alpha2) ?? 0);
        const below = value > 0 ? bubbleRadius(value, max) / Math.sqrt(k) + LABEL_GAP / k : 0;
        return [
          <text
            key={c.key}
            x={c.centre[0]}
            y={c.centre[1] + below}
            textAnchor="middle"
            dominantBaseline={below > 0 ? 'hanging' : 'central'}
            strokeWidth={3 / k}
          >
            {name}
          </text>,
        ];
      })}
    </g>
  );
}
