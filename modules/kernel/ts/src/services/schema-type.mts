// The TS type of a JSON Schema, for generated source such as an API client or typed config.

type JsonSchema = Record<string, unknown>;

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

const propName = (name: string): string => (IDENTIFIER.test(name) ? name : JSON.stringify(name));

const wrap = (t: string): string => (/[|&]/.test(t) && !t.startsWith('{') ? `(${t})` : t);

function objectType(s: JsonSchema, indent: string): string {
  const props = (s.properties ?? {}) as Record<string, JsonSchema>;
  const required = new Set((s.required ?? []) as string[]);
  const inner = `${indent}  `;
  const lines = Object.entries(props).map(([name, p]) => {
    const doc = typeof p.description === 'string' ? `${inner}/** ${p.description.replace(/\*\//g, '* /')} */\n` : '';
    return `${doc}${inner}${propName(name)}${required.has(name) ? '' : '?'}: ${tsType(p, inner)};`;
  });
  const extra = s.additionalProperties as JsonSchema | boolean | undefined;
  if (extra !== undefined && extra !== false) lines.push(`${inner}[key: string]: ${extra === true ? 'unknown' : tsType(extra, inner)};`);
  if (lines.length === 0) return extra === false ? 'Record<string, never>' : 'Record<string, unknown>';
  return `{\n${lines.join('\n')}\n${indent}}`;
}

function scalarType(s: JsonSchema, indent: string): string {
  switch (s.type) {
    case 'string':
      return 'string';
    case 'number':
    case 'integer':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'null':
      return 'null';
    case 'array':
      if (Array.isArray(s.prefixItems)) return `[${(s.prefixItems as JsonSchema[]).map((v) => tsType(v, indent)).join(', ')}]`;
      return `Array<${tsType(s.items as JsonSchema | undefined, indent)}>`;
    case 'object':
      return objectType(s, indent);
    default:
      return s.properties !== undefined ? objectType(s, indent) : 'unknown';
  }
}

/**
 * The TS type of a JSON Schema. A `$ref` or a form it does not know gives `unknown`. A property
 * with a `description` gets it as a doc comment. `indent` is the indent of the line that holds it.
 */
export function tsType(s: JsonSchema | boolean | undefined, indent = ''): string {
  if (s === undefined || s === true) return 'unknown';
  if (s === false) return 'never';
  if (typeof s.$ref === 'string') return 'unknown';
  if (s.const !== undefined) return JSON.stringify(s.const);
  if (Array.isArray(s.enum)) return s.enum.map((v) => JSON.stringify(v)).join(' | ') || 'never';
  const union = (s.anyOf ?? s.oneOf) as JsonSchema[] | undefined;
  if (Array.isArray(union)) return union.map((v) => wrap(tsType(v, indent))).join(' | ') || 'never';
  if (Array.isArray(s.allOf)) return (s.allOf as JsonSchema[]).map((v) => wrap(tsType(v, indent))).join(' & ') || 'unknown';
  if (Array.isArray(s.type)) return s.type.map((t) => wrap(tsType({ ...s, type: t }, indent))).join(' | ');
  return scalarType(s, indent);
}
