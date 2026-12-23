import { boolean, defineStory, json, select, type Story, text } from '@launchwrighthq/ui/stories';
import { type ReactNode, useMemo } from 'react';
import WorldMap, { type WorldMapProps } from '../world-map.tsx';
import { FORMAT_CONTROL, type FormatName, formatOf } from './chart-samples.mts';

const VALUES = { US: 5200, BR: 2100, DE: 1840, FR: 1210, GB: 1390, ES: 760, PL: 430, IN: 3100, JP: 980, AU: 610, ZA: 240, CA: 870, MX: 540 };
/** Countries that the atlas draws as a dot. */
const SMALL_VALUES = { SG: 920, MT: 140, BH: 260, MU: 75, FR: 1210 };

const COUNTRY_NAMES = { name: undefined, code: (alpha2: string) => alpha2 };

type WorldMapStoryProps = Omit<WorldMapProps, 'values' | 'formatValue' | 'countryName'> & {
  values: Record<string, number>;
  formatValue: FormatName;
  countryName: keyof typeof COUNTRY_NAMES;
};

function WorldMapStory({ values, formatValue, countryName, ...props }: WorldMapStoryProps): ReactNode {
  const byCountry = useMemo(() => new Map(Object.entries(values)), [values]);
  const nameOf = COUNTRY_NAMES[countryName];
  return <WorldMap {...props} values={byCountry} formatValue={formatOf(formatValue)} {...(nameOf === undefined ? {} : { countryName: nameOf })} />;
}

export const worldMapStories: Story[] = [
  defineStory<unknown>({
    id: 'world-map',
    group: 'Charts',
    component: WorldMap,
    render: WorldMapStory,
    from: '@launchwrighthq/console/world-map',
    layout: 'fill',
    about: 'A value per country, as a shade or as a bubble. A hover shows the value and the share of the total. A country that is too small for the map gets a dot. The module also has WorldMap as its default export, so a page can load it with lazy.',
    controls: {
      values: json(VALUES, { type: 'ReadonlyMap<string, number>', about: 'The value per ISO 3166 alpha-2 code. This story makes the map from an object.' }),
      label: text('Orders by country', { about: 'The name of the map for assistive technology.' }),
      metric: text('Orders', { about: 'What a value is, for the tooltip.' }),
      formatValue: FORMAT_CONTROL,
      countryName: select(['name', 'code'], 'name', { type: '(alpha2: string) => string', about: 'The words of a country. The default is its English name. This story can give the code.' }),
      mode: select(['shade', 'bubbles'], 'shade', { about: 'Shades each country by its value, or draws a bubble per country and the country names.' }),
      zoom: boolean(false, { about: 'Zoom in, zoom out and reset buttons at the top right. A drag pans a map that is zoomed in.' }),
      loading: boolean(false, { about: 'The values are still out: the land draws as a placeholder.' }),
    },
    presets: {
      bubbles: { mode: 'bubbles' },
      'bubbles with zoom': { mode: 'bubbles', zoom: true },
      'small countries': { values: SMALL_VALUES, zoom: true },
      'one country': { values: { DE: 1840 } },
      loading: { loading: true },
      empty: { values: {} },
    },
  }),
];
