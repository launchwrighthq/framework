/** @jsxImportSource react */
// The map of the Realtime page, in its own chunk: the cards load it with `lazy`. Each country is
// shaded by the square root of its users, so one large country does not leave every other one the
// same pale shade. A country path carries its count in a title for a hover; the list beside the
// map carries the same figures for a reader.
import type { ReactNode } from 'react';
import { COUNTRY_PATHS } from './realtime-atlas.mts';
import { MAP_HEIGHT, MAP_WIDTH } from './realtime-map-size.mts';

const MIN_OPACITY = 0.25;
const EMPTY_OPACITY = 0.14;

export interface RealtimeMapProps {
  /** The users per ISO 3166 alpha-2 code. */
  values: ReadonlyMap<string, number>;
  label: string;
}

export default function RealtimeMap({ values, label }: RealtimeMapProps): ReactNode {
  const top = Math.max(1, ...values.values());
  return (
    <svg viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`} role="img" aria-label={label} style={{ width: '100%', height: 'auto', display: 'block' }}>
      {Object.entries(COUNTRY_PATHS).map(([code, d]) => {
        const v = values.get(code);
        const opacity = v === undefined || v <= 0 ? EMPTY_OPACITY : MIN_OPACITY + (1 - MIN_OPACITY) * Math.sqrt(v / top);
        return (
          <path key={code} d={d} data-country={code} fill="var(--lw-color-primary)" fillOpacity={opacity} stroke="var(--lw-color-surface-container-lowest)" strokeWidth={0.6}>
            {v === undefined ? null : <title>{`${code}: ${v} online`}</title>}
          </path>
        );
      })}
    </svg>
  );
}
