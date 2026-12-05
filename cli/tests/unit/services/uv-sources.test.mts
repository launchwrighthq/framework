import { describe, expect, it } from 'vitest';
import { assertLineSources, launchwrightSources, setSources } from '../../../src/services/uv-sources.mts';

describe('setSources', () => {
  it('adds the table at the end of a file without one', () => {
    expect(setSources('[project]\nname = "p"\n', { 'launchwright-kernel': '{ path = "../fw" }' })).toBe('[project]\nname = "p"\n\n[tool.uv.sources]\nlaunchwright-kernel = { path = "../fw" }\n');
  });

  it('adds a line to an empty table at the end of the file', () => {
    expect(setSources('[tool.uv.sources]\n', { 'launchwright-db': '{ path = "x" }' })).toBe('[tool.uv.sources]\nlaunchwright-db = { path = "x" }\n');
  });

  it('removes the line of a package whose value is null', () => {
    const text = '[tool.uv.sources]\nlaunchwright-db = { path = "x" }\nother = { path = "y" }\n\n[tool.ruff]\n';
    expect(setSources(text, { 'launchwright-db': null })).toBe('[tool.uv.sources]\nother = { path = "y" }\n\n[tool.ruff]\n');
  });
});

describe('launchwrightSources', () => {
  it('reads the value text of each launchwright line only', () => {
    const text = '[tool.uv.sources]\nlaunchwright-db = { git = "g", tag = "v1" }\nother = { path = "y" }\n';
    expect([...launchwrightSources(text)]).toEqual([['launchwright-db', '{ git = "g", tag = "v1" }']]);
  });
});

describe('assertLineSources', () => {
  it('refuses a uv source written as its own table', () => {
    const text = '[tool.uv.sources.launchwright-db]\ngit = "g"\n';
    expect(() => assertLineSources(text, { 'launchwright-db': { git: 'g' } }, ['launchwright-db'])).toThrow('write the uv source of launchwright-db as one line');
  });
});
