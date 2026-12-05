import { describe, expect, it } from 'vitest';
import { addCiGateSteps } from '../../src/config-gate.mts';

const LAB = { name: 'lab', cmd: 'lw lab check' };
const BRAND = { name: 'brand', cmd: 'lw brand check' };

function config(ci: string): string {
  return `export default defineConfig({\n  name: 'shop',\n  modules: {\n    db: {},\n    ci: ${ci},\n  },\n});\n`;
}

describe('addCiGateSteps', () => {
  it('appends a step to a one-line gate array', () => {
    expect(addCiGateSteps(config("{ gate: [{ name: 'brand', cmd: 'lw brand check' }] }"), [LAB])).toContain(
      "ci: { gate: [{ name: 'brand', cmd: 'lw brand check' }, { name: 'lab', cmd: 'lw lab check' }] },",
    );
  });

  it('appends a step on its own line to a gate array on several lines', () => {
    const text = config("{\n      gate: [\n        { name: 'brand', cmd: 'lw brand check' },\n      ],\n    }");
    expect(addCiGateSteps(text, [LAB])).toContain(
      "      gate: [\n        { name: 'brand', cmd: 'lw brand check' },\n        { name: 'lab', cmd: 'lw lab check' },\n      ],",
    );
  });

  it('fills an empty gate array and adds a gate key to a ci without one', () => {
    expect(addCiGateSteps(config('{ gate: [] }'), [LAB])).toContain("ci: { gate: [{ name: 'lab', cmd: 'lw lab check' }] },");
    expect(addCiGateSteps(config('{}'), [BRAND, LAB])).toContain("gate: [{ name: 'brand', cmd: 'lw brand check' }, { name: 'lab', cmd: 'lw lab check' }]");
  });

  it('adds no step whose name the gate holds, and leaves a config without ci alone', () => {
    const text = config("{ gate: [{ name: 'lab', cmd: 'lw lab check --strict' }] }");
    expect(addCiGateSteps(text, [LAB])).toBe(text);
    const noCi = "export default defineConfig({ modules: { db: {} } });\n";
    expect(addCiGateSteps(noCi, [LAB])).toBe(noCi);
  });

  it('names the steps to add by hand when ci or its gate is not a literal', () => {
    expect(() => addCiGateSteps(config('ciOptions'), [LAB])).toThrow("modules.ci is not an object literal; add these steps to ci.gate by hand: { name: 'lab', cmd: 'lw lab check' }");
    expect(() => addCiGateSteps(config('{ gate: steps }'), [LAB])).toThrow('modules.ci.gate is not an array literal');
  });
});
