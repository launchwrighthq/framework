// The JSON Schema of each module config section, from its zod schema. Python
// settings load the document with `load_section_schemas`, check a raw section with
// `check_section`, and `section_drift` names each key where a Python model differs.
import { z } from '@launchwrighthq/kernel';

/** One JSON Schema per section name. */
export interface SectionSchemaDocument {
  version: 1;
  sections: Record<string, Record<string, unknown>>;
}

/**
 * The JSON Schema (draft 2020-12) of the input of a section: a key with a default is optional,
 * and the schema holds the default. A type that JSON cannot hold, such as a function, becomes
 * `{}`, which takes any value.
 */
export function sectionJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const out = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any', target: 'draft-2020-12' }) as Record<string, unknown>;
  delete out.$schema;
  return out;
}

/** The document of `sections`, sorted by section name. */
export function sectionSchemaDocument(sections: Readonly<Record<string, z.ZodType>>): SectionSchemaDocument {
  const names = Object.keys(sections).sort();
  return { version: 1, sections: Object.fromEntries(names.map((name) => [name, sectionJsonSchema(sections[name] as z.ZodType)])) };
}

/** The text of a section schema file: JSON with two spaces and a final newline. */
export function sectionSchemaText(doc: SectionSchemaDocument): string {
  return `${JSON.stringify(doc, null, 2)}\n`;
}
