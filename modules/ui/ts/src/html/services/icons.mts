// The lucide icons that the binding draws. The lucide packages of the kits import React or Solid, so
// the shapes stand here. `icons.dom.test.tsx` compares each one with lucide-react.
import { type Attributes, h, type ViewNode } from './view.mts';

type Shape = readonly [tag: string, attributes: Attributes];

const path = (d: string): Shape => ['path', { d }];
const RING: Shape = ['circle', { cx: 12, cy: 12, r: 10 }];

export const ICONS = {
  bell: [path('M10.268 21a2 2 0 0 0 3.464 0'), path('M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326')],
  'calendar-days': [
    path('M8 2v3'),
    path('M16 2v3'),
    ['rect', { x: 3, y: 3, width: 18, height: 18, rx: 2 }],
    ...['M3 9h18', 'M8 13h.01', 'M12 13h.01', 'M16 13h.01', 'M8 17h.01', 'M12 17h.01', 'M16 17h.01'].map(path),
  ],
  check: [path('M20 6 9 17l-5-5')],
  'chevron-down': [path('m6 9 6 6 6-6')],
  'chevron-left': [path('m15 18-6-6 6-6')],
  'chevron-right': [path('m9 18 6-6-6-6')],
  'chevrons-up-down': [path('m7 15 5 5 5-5'), path('m7 9 5-5 5 5')],
  'circle-check': [RING, path('m16 9-5.5 5.5L8 12')],
  'circle-x': [RING, path('m15 9-6 6'), path('m9 9 6 6')],
  globe: [RING, path('M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20'), path('M2 12h20')],
  info: [RING, path('M12 16v-4'), path('M12 8h.01')],
  'triangle-exclamation-point': [path('m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3'), path('M12 9v4'), path('M12 17h.01')],
  x: [path('M18 6 6 18'), path('m6 6 12 12')],
} as const satisfies Record<string, readonly Shape[]>;

export type IconName = keyof typeof ICONS;

/** An icon that assistive technology skips, with the markup of the lucide components. */
export function icon(name: IconName, className = ''): ViewNode {
  const shapes: readonly Shape[] = ICONS[name];
  return h(
    'svg',
    {
      width: 24,
      height: 24,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      class: `lucide lucide-${name} ${className}`.trim(),
      'aria-hidden': 'true',
    },
    shapes.map(([tag, attributes]) => h(tag, attributes)),
  );
}
