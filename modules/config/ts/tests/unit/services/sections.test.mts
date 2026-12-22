import { describe, expect, it } from 'vitest';
import { configSection, sectionJsonSchema, sectionSchemaDocument, sectionSchemaText } from '../../../src/index.mts';

describe('sectionJsonSchema', () => {
  it('gives the input schema of the config section with its defaults', () => {
    const schema = sectionJsonSchema(configSection) as { properties: Record<string, { default?: unknown }>; required?: string[] };
    expect(schema.properties.refreshMs?.default).toBe(30000);
    expect(schema.properties.channel?.default).toBe('lw_config');
    expect(Object.keys(schema.properties).sort()).toEqual(['auditTable', 'channel', 'document', 'environment', 'listen', 'machineId', 'precedence', 'pythonKeys', 'pythonPath', 'refreshMs', 'refreshSeconds', 'scopes', 'table']);
    expect(schema.required ?? []).toEqual([]);
  });
});

describe('sectionSchemaDocument', () => {
  it('writes one schema per section, sorted by name, as stable text', () => {
    const doc = sectionSchemaDocument({ zeta: configSection, config: configSection });
    expect(Object.keys(doc.sections)).toEqual(['config', 'zeta']);
    expect(doc.version).toBe(1);
    expect(sectionSchemaText(doc)).toBe(`${JSON.stringify(doc, null, 2)}\n`);
  });
});
