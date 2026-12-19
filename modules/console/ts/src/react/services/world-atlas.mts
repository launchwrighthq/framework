// The world of the kit world map, projected once: the countries of the Natural Earth 110m atlas
// without Antarctica, each with its SVG path and its ISO 3166 alpha-2 code. Only the lazy map chunk
// imports this file, so the atlas (about 100 KB) stays out of every other screen.
import { geoNaturalEarth1, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import world from 'world-atlas/countries-110m.json' with { type: 'json' };
import { ConsoleKitError } from './kit-error.mts';
import { WORLD_MAP_HEIGHT, WORLD_MAP_WIDTH } from './world-map-size.mts';
import { SMALL_COUNTRIES } from './world-small-countries.mts';
/** ISO 3166-1 numeric: Antarctica is a fifth of the map and holds nobody. */
const ANTARCTICA = '010';

/** ISO 3166-1 numeric to alpha-2, for each numeric id of the 110m atlas. */
const ALPHA2 = new Map(
  (
    '004AF 008AL 012DZ 024AO 031AZ 032AR 036AU 040AT 044BS 050BD 051AM 056BE 064BT 068BO 070BA 072BW 076BR 084BZ 090SB 096BN ' +
    '100BG 104MM 108BI 112BY 116KH 120CM 124CA 140CF 144LK 148TD 152CL 156CN 158TW 170CO 178CG 180CD 188CR 191HR 192CU 196CY ' +
    '203CZ 204BJ 208DK 214DO 218EC 222SV 226GQ 231ET 232ER 233EE 238FK 242FJ 246FI 250FR 260TF 262DJ 266GA 268GE 270GM 275PS ' +
    '276DE 288GH 300GR 304GL 320GT 324GN 328GY 332HT 340HN 348HU 352IS 356IN 360ID 364IR 368IQ 372IE 376IL 380IT 384CI 388JM ' +
    '392JP 398KZ 400JO 404KE 408KP 410KR 414KW 417KG 418LA 422LB 426LS 428LV 430LR 434LY 440LT 442LU 450MG 454MW 458MY 466ML ' +
    '478MR 484MX 496MN 498MD 499ME 504MA 508MZ 512OM 516NA 524NP 528NL 540NC 548VU 554NZ 558NI 562NE 566NG 578NO 586PK 591PA ' +
    '598PG 600PY 604PE 608PH 616PL 620PT 624GW 626TL 630PR 634QA 642RO 643RU 646RW 682SA 686SN 688RS 694SL 703SK 704VN 705SI ' +
    '706SO 710ZA 716ZW 724ES 728SS 729SD 732EH 740SR 748SZ 752SE 756CH 760SY 762TJ 764TH 768TG 780TT 784AE 788TN 792TR 795TM ' +
    '800UG 804UA 807MK 818EG 826GB 834TZ 840US 854BF 858UY 860UZ 862VE 887YE 894ZM'
  )
    .split(' ')
    .map((pair) => [pair.slice(0, 3), pair.slice(3)] as const),
);
/** The shapes that carry no numeric id: Kosovo has the user-assigned code XK; N. Cyprus and Somaliland have none. */
const BY_NAME: Readonly<Record<string, string>> = { Kosovo: 'XK' };

export interface AtlasCountry {
  /** The id of the shape, else its name. */
  key: string;
  d: string;
  /** Null for a shape with no ISO code. */
  alpha2: string | null;
  /** The name in the atlas. */
  name: string;
  /** The centre of the largest landmass in map units: the bubble and the label of the country sit here. */
  centre: readonly [number, number];
  /** The width of the largest landmass in map units: a label shows only when it fits. */
  span: number;
}

/** A country the atlas draws no shape for: the map marks it with a dot at `x`, `y` in map units. */
export interface SmallCountry {
  /** `small:` and the code, apart from every shape key. */
  key: string;
  alpha2: string;
  name: string;
  x: number;
  y: number;
}

type Topology = Parameters<typeof feature>[0];
type Geometry = GeoJSON.Geometry;

/** The largest polygon of a country with islands or overseas parts, so France centres on France. */
function mainland(geometry: Geometry, area: (shape: Geometry) => number): Geometry {
  if (geometry.type !== 'MultiPolygon') return geometry;
  const parts: Geometry[] = geometry.coordinates.map((coordinates) => ({ type: 'Polygon', coordinates }));
  return parts.reduce((best, part) => (area(part) > area(best) ? part : best));
}

function worldOf(topology: Topology): { countries: AtlasCountry[]; small: SmallCountry[] } {
  const object = topology.objects['countries'];
  if (object?.type !== 'GeometryCollection') throw new ConsoleKitError('console.world_map.atlas', 'world-atlas/countries-110m.json has no countries collection.');
  const shapes = feature(topology, object).features.filter((shape) => shape.id !== ANTARCTICA);
  const projection = geoNaturalEarth1().fitSize([WORLD_MAP_WIDTH, WORLD_MAP_HEIGHT], { type: 'FeatureCollection', features: shapes });
  const draw = geoPath(projection);
  const countries = shapes.map((shape) => {
    const name = String((shape.properties as { name?: unknown } | null)?.name ?? '');
    const id = shape.id === undefined ? null : String(shape.id);
    const land = mainland(shape.geometry, (part) => draw.area(part));
    const [[left], [right]] = draw.bounds(land);
    return { key: id ?? name, d: draw(shape) ?? '', alpha2: (id === null ? BY_NAME[name] : ALPHA2.get(id)) ?? null, name, centre: draw.centroid(land), span: right - left };
  });
  // A code with a shape, such as Kosovo here, keeps its shape and gets no dot.
  const drawn = new Set(countries.map((c) => c.alpha2));
  const small = Object.entries(SMALL_COUNTRIES).flatMap(([alpha2, point]) => {
    const at = drawn.has(alpha2) ? null : projection([point[0], point[1]]);
    return at ? [{ key: `small:${alpha2}`, alpha2, name: alpha2, x: at[0], y: at[1] }] : [];
  });
  return { countries, small };
}

const WORLD = worldOf(world as unknown as Topology);
export const COUNTRIES: readonly AtlasCountry[] = WORLD.countries;
/** The countries of `SMALL_COUNTRIES` that have no shape in the atlas, projected. */
export const SMALL: readonly SmallCountry[] = WORLD.small;
