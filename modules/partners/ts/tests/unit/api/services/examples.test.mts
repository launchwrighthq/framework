// The examples of the partner API: each route of the reference shows a request and an answer, each
// OpenAPI operation an answer example, and a generated example parses with the schemas of its entry.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER_API, type PartnerApiEntry, partnerApiEntries, referenceMarkdown, referenceOpenApi } from '../../../../src/api/index.mts';
import { exampleInput, examplesOf, generatedExample } from '../../../../src/api/services/examples.mts';
import { type ApiApp, apiApp } from '../../../support/partner-api.mts';

let t: ApiApp;
beforeEach(async () => {
  t = await apiApp();
});
afterEach(async () => {
  await t.close();
});

const all = (): boolean => true;
type Operation = { operationId: string; responses: Record<string, { content?: Record<string, { examples?: Record<string, unknown> }> }> };

/** The Markdown section of one route: from its request line to the next route heading. */
function sectionOf(markdown: string, e: PartnerApiEntry): string {
  const start = markdown.indexOf(`\`${e.method} /v1/partner${e.path}\``);
  if (start < 0) return '';
  const end = markdown.indexOf('\n### ', start);
  return markdown.slice(start, end < 0 ? undefined : end);
}

describe('partner API examples', () => {
  it('shows an example request and answer for every route of the reference', () => {
    const api = t.app.get(PARTNER_API);
    const markdown = referenceMarkdown(api, 'https://app.example.com', all);
    const missing = api.entries.filter((e) => {
      const section = sectionOf(markdown, e);
      return !section.includes('**Example') || !section.includes('Answer (');
    });
    expect(missing.map((e) => e.tool)).toEqual([]);
  });

  it('gives every OpenAPI operation an answer example', () => {
    const api = t.app.get(PARTNER_API);
    const doc = referenceOpenApi(api, 'https://app.example.com', all) as { paths: Record<string, Record<string, Operation>> };
    const ops = Object.values(doc.paths).flatMap((byMethod) => Object.values(byMethod));
    const missing = ops.filter((op) => {
      const success = Object.entries(op.responses).find(([status]) => status.startsWith('2'))?.[1];
      return Object.keys(success?.content?.['application/json']?.examples ?? {}).length === 0;
    });
    expect(missing.map((op) => op.operationId)).toEqual([]);
    expect(ops.length).toBe(api.entries.length);
  });

  it('makes a generated request and answer that parse with the schemas of each entry', () => {
    const failed = partnerApiEntries(t.app).flatMap((e) => {
      const example = generatedExample(e);
      const input = e.input?.safeParse(exampleInput(e));
      const output = e.output?.safeParse(example.output);
      return [...(input?.success === false ? [`${e.tool} input: ${input.error.message}`] : []), ...(output?.success === false ? [`${e.tool} output: ${output.error.message}`] : [])];
    });
    expect(failed).toEqual([]);
  });

  it('keeps the answer of a hand example that parses with the output schema', () => {
    const failed = partnerApiEntries(t.app).flatMap((e) => {
      if (e.examples === undefined || e.output === undefined) return [];
      return e.examples.flatMap((x) => (x.output === undefined || e.output?.safeParse(x.output).success === true ? [] : [e.tool]));
    });
    expect(failed).toEqual([]);
  });

  it('puts the path parameters in params and the input of a write in the body', () => {
    const entries = partnerApiEntries(t.app);
    const update = entries.find((e) => e.tool === 'links_update') as PartnerApiEntry;
    const example = generatedExample(update);
    expect(example.params).toEqual({ id: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(example.body).toBeTypeOf('object');
    expect(example.body).not.toHaveProperty('id');
    const list = entries.find((e) => e.tool === 'links_list') as PartnerApiEntry;
    expect(examplesOf(list)).toBe(list.examples);
  });
});
