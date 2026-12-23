// Marks on the schema of an answer. A mark names a figure class, such as `payments`. `dropMarked`
// takes the marked fields and rows out of an answer for a viewer who may not see the class. A
// dropped field is absent, never 0, so a page can tell a hidden figure from a figure of zero.
import { LaunchwrightError, z } from '@launchwrighthq/kernel';

type AnySchema = z.core.$ZodType;

interface Mark {
  name: string;
  /** Absent: the mark hides every value. Present: it hides the values for which it answers true. */
  when?: (value: unknown) => boolean;
}

/** A registry hands the entry of a schema down to its clones, so `.describe()` keeps a mark. */
const MARKS = z.registry<Mark>();

/** The marks of a schema tree, once per schema. */
const FOUND = new WeakMap<AnySchema, ReadonlySet<string>>();

const HIDDEN = Symbol('hidden');

type AnyDef = { type: string } & Record<string, unknown>;

const defOf = (schema: AnySchema): AnyDef => schema._zod.def as unknown as AnyDef;
const markOf = (schema: AnySchema): Mark | undefined => MARKS.get(schema as z.ZodType) as Mark | undefined;

/** The wrapper types whose value is the value of the inner schema. */
const WRAPPERS = ['optional', 'nullable', 'default', 'prefault', 'nonoptional', 'readonly', 'catch'];

/** Marks a field with a figure class. The field becomes optional: a viewer without the class gets no such key. */
export function markedField<T extends z.ZodType>(name: string, schema: T): z.ZodOptional<T> {
  const field = schema.optional();
  MARKS.add(field, { name });
  return field;
}

/**
 * Marks the rows whose value belongs to a figure class. A hidden row leaves its array or record.
 * In an optional field it leaves the field out, and in a nullable field it gives null.
 */
export function markedRow<T extends z.ZodType>(name: string, schema: T, when: (row: z.input<T>) => boolean): T {
  const row = schema.clone() as T;
  MARKS.add(row, { name, when: when as (value: unknown) => boolean });
  return row;
}

/** The schemas directly under `schema`. */
function childrenOf(schema: AnySchema): AnySchema[] {
  const def = defOf(schema);
  const at = (...keys: string[]) => keys.map((k) => def[k]).filter((s) => s !== undefined && s !== null) as AnySchema[];
  if (WRAPPERS.includes(def.type)) return at('innerType');
  if (def.type === 'object') return [...Object.values(def.shape as Record<string, AnySchema>), ...at('catchall')];
  if (def.type === 'array') return at('element');
  if (def.type === 'union') return def.options as AnySchema[];
  if (def.type === 'lazy') return [(def.getter as () => AnySchema)()];
  if (def.type === 'tuple') return [...(def.items as AnySchema[]), ...at('rest')];
  return at('keyType', 'valueType', 'in', 'out', 'left', 'right');
}

/** The figure classes that `schema` marks anywhere in its tree. */
export function marksOf(schema: AnySchema): ReadonlySet<string> {
  const known = FOUND.get(schema);
  if (known !== undefined) return known;
  const names = new Set<string>();
  const seen = new Set<AnySchema>();
  const visit = (s: AnySchema): void => {
    if (seen.has(s)) return;
    seen.add(s);
    const mark = markOf(s);
    if (mark !== undefined) names.add(mark.name);
    childrenOf(s).forEach(visit);
  };
  visit(schema);
  FOUND.set(schema, names);
  return names;
}

type Sees = (name: string) => boolean;

const hasHidden = (schema: AnySchema, sees: Sees): boolean => [...marksOf(schema)].some((name) => !sees(name));

const accepts = (schema: AnySchema, value: unknown): boolean => (schema as z.ZodType).safeParse(value).success;

function dropInObject(def: AnyDef, value: Record<string, unknown>, sees: Sees): unknown {
  const out = { ...value };
  const shape = def.shape as Record<string, AnySchema>;
  for (const key of Object.keys(value)) {
    const field = shape[key] ?? (def.catchall as AnySchema | undefined);
    if (field === undefined) continue;
    const kept = drop(field, value[key], sees);
    if (kept !== HIDDEN) out[key] = kept;
    else if (accepts(field, undefined)) delete out[key];
    else if (accepts(field, null)) out[key] = null;
    else return HIDDEN;
  }
  return out;
}

/** Every option that takes the value drops its marks. When none takes it, all of them do. */
function dropInUnion(options: AnySchema[], value: unknown, sees: Sees): unknown {
  const fits = options.filter((o) => accepts(o, value));
  let out = value;
  for (const option of fits.length > 0 ? fits : options) {
    out = drop(option, out, sees);
    if (out === HIDDEN) return HIDDEN;
  }
  return out;
}

function dropInRecord(def: AnyDef, value: Record<string, unknown>, sees: Sees): unknown {
  const kept = Object.entries(value).map(([k, v]) => [k, drop(def.valueType as AnySchema, v, sees)] as const);
  return Object.fromEntries(kept.filter(([, v]) => v !== HIDDEN));
}

function drop(schema: AnySchema, value: unknown, sees: Sees): unknown {
  if (value === undefined || !hasHidden(schema, sees)) return value;
  const mark = markOf(schema);
  const refused = mark !== undefined && !sees(mark.name);
  if (refused && mark.when === undefined) return HIDDEN;
  if (value === null) return value;
  if (refused && mark.when?.(value) === true) return HIDDEN;
  if (childrenOf(schema).every((child) => !hasHidden(child, sees))) return value;
  const def = defOf(schema);
  if (WRAPPERS.includes(def.type)) return drop(def.innerType as AnySchema, value, sees);
  if (def.type === 'object') return dropInObject(def, value as Record<string, unknown>, sees);
  if (def.type === 'array') return (value as unknown[]).map((v) => drop(def.element as AnySchema, v, sees)).filter((v) => v !== HIDDEN);
  if (def.type === 'record') return dropInRecord(def, value as Record<string, unknown>, sees);
  if (def.type === 'union') return dropInUnion(def.options as AnySchema[], value, sees);
  if (def.type === 'lazy') return drop((def.getter as () => AnySchema)(), value, sees);
  throw new LaunchwrightError('console.twin.mark', `A mark sits inside a schema of the type ${def.type}, which no answer can drop it from. Put it in an object, an array, a record or a union.`);
}

/**
 * The answer without the marked fields and rows of the classes that `sees` refuses, or undefined
 * when the answer itself is hidden. The value does not change: a changed part is a copy.
 */
export function dropMarked(schema: AnySchema, value: unknown, sees: Sees): unknown {
  const out = drop(schema, value, sees);
  return out === HIDDEN ? undefined : out;
}
