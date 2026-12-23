// The form fields of a value whose shape a product declares as a zod schema, such as the fields of an
// offer. The server gives the JSON schema, and the console draws one typed field per property.
import type { TypedField } from '@launchwrighthq/console/react';

/** The part of a JSON schema of a property that a form field reads. */
interface Property {
  type?: string;
  title?: string;
  description?: string;
  enum?: unknown[];
  default?: unknown;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  minLength?: number;
  maxLength?: number;
}

/** The JSON schema of an object, as `z.toJSONSchema` gives it. */
export type ObjectSchema = Record<string, unknown>;

const propertiesOf = (schema: ObjectSchema): Record<string, Property> => (schema.properties ?? {}) as Record<string, Property>;
const requiredOf = (schema: ObjectSchema): readonly string[] => (schema.required ?? []) as string[];
const isEmpty = (value: unknown): boolean => value === undefined || value === null || value === '';

/** `freeDays` and `free_days` read "Free days". */
function wordsOf(key: string): string {
  const text = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function fieldOf(key: string, p: Property): TypedField | null {
  const hint = p.description ?? (isEmpty(p.default) ? undefined : `Empty: ${String(p.default)}.`);
  const base = { key, label: p.title ?? wordsOf(key), ...(hint === undefined ? {} : { hint }) };
  if (p.enum !== undefined) return p.enum.every((v) => typeof v === 'string') ? { ...base, kind: 'choice', options: p.enum.map((v) => ({ value: v, label: wordsOf(v) })) } : null;
  if (p.type === 'boolean') return { ...base, kind: 'boolean' };
  if (p.type === 'string') return { ...base, kind: 'text', ...(p.maxLength === undefined ? {} : { max: p.maxLength }) };
  if (p.type !== 'number' && p.type !== 'integer') return null;
  return { ...base, kind: 'number', ...(p.minimum === undefined ? {} : { min: p.minimum }), ...(p.maximum === undefined ? {} : { max: p.maximum }), ...(p.type === 'integer' ? { step: 1 } : {}) };
}

/** One field per property, or null when a property has a shape that no field holds, such as a list. */
export function fieldsOfSchema(schema: ObjectSchema): TypedField[] | null {
  if (schema.type !== 'object') return null;
  const fields = Object.entries(propertiesOf(schema)).map(([key, p]) => fieldOf(key, p));
  return fields.every((f) => f !== null) ? fields : null;
}

/** The first value of a new object: each required switch is off. */
export function firstValues(schema: ObjectSchema): Record<string, unknown> {
  const required = requiredOf(schema);
  return Object.fromEntries(Object.entries(propertiesOf(schema)).flatMap(([key, p]) => (p.type === 'boolean' && required.includes(key) ? [[key, false]] : [])));
}

/** The values without the fields that are empty. */
export const filledValues = (values: Readonly<Record<string, unknown>>): Record<string, unknown> => Object.fromEntries(Object.entries(values).filter(([, v]) => !isEmpty(v)));

function numberProblem(p: Property, n: number): string | null {
  if (!Number.isFinite(n) || (p.type === 'integer' && !Number.isInteger(n))) return p.type === 'integer' ? 'Enter a whole number.' : 'Enter a number.';
  if (p.minimum !== undefined && n < p.minimum) return `The least is ${p.minimum}.`;
  if (p.exclusiveMinimum !== undefined && n <= p.exclusiveMinimum) return `It is more than ${p.exclusiveMinimum}.`;
  if (p.maximum !== undefined && n > p.maximum) return `The most is ${p.maximum}.`;
  if (p.exclusiveMaximum !== undefined && n >= p.exclusiveMaximum) return `It is less than ${p.exclusiveMaximum}.`;
  return null;
}

function textProblem(p: Property, text: string): string | null {
  if (p.minLength !== undefined && text.length < p.minLength) return `It has ${p.minLength} characters at least.`;
  return p.maxLength !== undefined && text.length > p.maxLength ? `It has ${p.maxLength} characters at most.` : null;
}

/** What is wrong with each filled field, by its key, and whether a required field is empty. */
export function checkValues(schema: ObjectSchema, values: Readonly<Record<string, unknown>>): { errors: Record<string, string>; missing: boolean } {
  const errors: Record<string, string> = {};
  for (const [key, p] of Object.entries(propertiesOf(schema))) {
    const value = values[key];
    const problem = typeof value === 'number' ? numberProblem(p, value) : typeof value === 'string' && value !== '' ? textProblem(p, value) : null;
    if (problem !== null) errors[key] = problem;
  }
  return { errors, missing: requiredOf(schema).some((key) => isEmpty(values[key])) };
}
