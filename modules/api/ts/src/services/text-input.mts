// Reads the typed fields of an endpoint input that came as text.
import { z } from '@launchwrighthq/kernel';

/** The schema that a wrapper (optional, nullable, default) or the input side of a pipe holds, or undefined. */
function innerSchema(schema: z.ZodType): z.ZodType | undefined {
  const def: object = schema.def;
  const inner = 'innerType' in def ? def.innerType : schema.def.type === 'pipe' && 'in' in def ? def.in : undefined;
  return inner instanceof z.ZodType ? inner : undefined;
}

/** The zod type name of a schema, without optional, nullable and default wrappers. */
function baseType(schema: z.ZodType): string {
  let current = schema;
  for (let i = 0; i < 10; i += 1) {
    const inner = innerSchema(current);
    if (inner === undefined) break;
    current = inner;
  }
  return current.def.type;
}

/** The fields of an object schema, or undefined. */
export function objectShape(schema: z.ZodType): Record<string, z.ZodType> | undefined {
  if (schema instanceof z.ZodObject) return schema.shape;
  const inner = innerSchema(schema);
  return inner === undefined ? undefined : objectShape(inner);
}

/** A plain decimal: an optional minus, digits, and an optional point with digits. No `+`, space, exponent or hex. */
const PLAIN_DECIMAL = /^-?[0-9]+(?:\.[0-9]+)?$/;

/**
 * Parses number and boolean fields that came as text from the query or the path. A number must be
 * a plain decimal. Any other text stays text, so the schema refuses it.
 */
export function coerceText(schema: z.ZodType, raw: unknown, keys: ReadonlySet<string>): unknown {
  const shape = objectShape(schema);
  if (shape === undefined || typeof raw !== 'object' || raw === null || Array.isArray(raw)) return raw;
  const out: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
  for (const [key, field] of Object.entries(shape)) {
    const value = out[key];
    if (!keys.has(key) || typeof value !== 'string') continue;
    const type = baseType(field);
    if ((type === 'number' || type === 'int') && PLAIN_DECIMAL.test(value) && Number.isFinite(Number(value))) out[key] = Number(value);
    else if (type === 'boolean' && (value === 'true' || value === 'false')) out[key] = value === 'true';
  }
  return out;
}
