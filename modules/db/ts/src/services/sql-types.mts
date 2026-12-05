// The snapshot form of a Postgres type name: the form that drizzle builders give, so an imported
// column and a `col` column of one type have one snapshot type.

const ALIASES: Record<string, string> = {
  int: 'integer',
  int4: 'integer',
  int8: 'bigint',
  int2: 'smallint',
  float: 'double precision',
  float8: 'double precision',
  float4: 'real',
  bool: 'boolean',
  timestamptz: 'timestamp with time zone',
  'timestamp without time zone': 'timestamp',
  timetz: 'time with time zone',
  'time without time zone': 'time',
  'character varying': 'varchar',
  character: 'char',
  decimal: 'numeric',
};

/** `float(p)`: Postgres takes p up to 24 as `real` and p from 25 to 53 as `double precision`. */
function floatType(precision: number): string {
  return precision <= 24 ? 'real' : 'double precision';
}

/** The snapshot form of a type name, for example `FLOAT` is `double precision` and `CHARACTER VARYING(40)` is `varchar(40)`. */
export function canonicalType(raw: string): string {
  const text = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  const array = /^(.*?)\s*\[\]$/.exec(text);
  if (array?.[1] !== undefined) return `${canonicalType(array[1])}[]`;
  const sized = /^([a-z ]+?)\s*\((.*)\)(.*)$/.exec(text);
  if (sized?.[1] !== undefined && sized[2] !== undefined) {
    const base = ALIASES[sized[1]] ?? sized[1];
    const args = sized[2].split(',').map((a) => a.trim());
    if (base === 'double precision' && args.length === 1) return floatType(Number(args[0]));
    const rest = (sized[3] ?? '').trim();
    return `${base}(${args.join(', ')})${rest === '' || rest === 'without time zone' ? '' : ` ${rest}`}`;
  }
  return ALIASES[text] ?? text;
}

const TS_TYPES: Array<[RegExp, string]> = [
  [/^(smallint|integer|real|double precision)$/, 'number'],
  [/^boolean$/, 'boolean'],
  [/^(timestamp|date)\b/, 'Date'],
  [/^(json|jsonb)$/, 'unknown'],
  [/^bytea$/, 'Uint8Array'],
  [/^(text|varchar|char|uuid|bigint|numeric|time|interval|inet|cidr|citext)\b/, 'string'],
];

/** The TS type that node-postgres gives for a snapshot type. An unknown type, such as an enum, is `string`. */
export function sqlTsType(type: string): string {
  if (type.endsWith('[]')) return `${sqlTsType(type.slice(0, -2))}[]`;
  return TS_TYPES.find(([re]) => re.test(type))?.[1] ?? 'string';
}
