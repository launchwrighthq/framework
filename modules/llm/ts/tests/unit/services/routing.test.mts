// The chain syntax of contracts/llm-routing.schema.json. fixtures/routing-cases.json is the
// shared set of cases; the Python side runs the same file.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CHAIN_PATTERN, checkRouting, FLAG_ALIASES, formatChain, normalizeChain, parseChain, resolveChain, type RouteLink, type Routing, unknownFlags } from '../../../src/services/routing.mts';

const CASES = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../fixtures/routing-cases.json', import.meta.url)), 'utf8')) as {
  valid: Array<{ chain: string; canonical?: string; links: RouteLink[] }>;
  invalid: Array<{ chain: string; reason: string }>;
  resolve: { routing: Routing; cases: Array<{ task: string; context: { tenant?: string; locale?: string }; request?: string; source: string; chain: string }> };
};
const CONTRACT = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../../../contracts/llm-routing.schema.json', import.meta.url)), 'utf8')) as {
  $defs: { chain: { pattern: string } };
};

describe('parseChain', () => {
  for (const c of CASES.valid) {
    it(`parses ${c.chain}`, () => {
      expect(parseChain(c.chain)).toEqual(c.links);
      expect(formatChain(c.links)).toBe(c.canonical ?? c.chain);
    });
  }
  for (const c of CASES.invalid) {
    it(`refuses "${c.chain}" (${c.reason})`, () => {
      expect(() => parseChain(c.chain)).toThrow(expect.objectContaining({ code: 'llm.route.invalid' }));
    });
  }
  it('agrees with the pattern of the contract on every case', () => {
    const contract = new RegExp(CONTRACT.$defs.chain.pattern);
    for (const re of [contract, CHAIN_PATTERN]) {
      for (const c of CASES.valid) expect(re.test(c.chain)).toBe(true);
      for (const c of CASES.invalid) expect(re.test(c.chain)).toBe(false);
    }
  });
});

describe('resolveChain', () => {
  for (const c of CASES.resolve.cases) {
    it(`gives ${c.chain} for ${c.task} ${JSON.stringify(c.context)}${c.request ? ` with request ${c.request}` : ''}`, () => {
      const r = resolveChain(CASES.resolve.routing, c.task, c.context, c.request);
      expect(r.source).toBe(c.source);
      expect(r.chain).toBe(c.chain);
    });
  }
  it('throws llm.task.unrouted without a chain and without a fallback', () => {
    expect(() => resolveChain({ tasks: {} }, 'x')).toThrow(expect.objectContaining({ code: 'llm.task.unrouted' }));
  });
});

describe('checkRouting', () => {
  it('names the key of a chain with an unknown profile, an unknown flag and a bad task name', () => {
    const problems = checkRouting({ tasks: { summarize: 'anthropic|nope', 'Bad-Task': 'anthropic', translate: 'anthropic::fast' }, fallback: 'ghost' }, ['anthropic']);
    expect(problems.map((p) => p.key)).toEqual(['llm.tasks.summarize', 'llm.tasks.Bad-Task', 'llm.tasks.translate', 'llm.fallback']);
    expect(problems[0]?.reason).toContain('names profile "nope"');
    expect(problems[2]?.reason).toContain('unknown flags fast');
  });
  it('names the key of a limits entry with a bad task name', () => {
    const problems = checkRouting({ tasks: {}, limits: { 'Bad-Task': { budgetMs: 1000 }, classify: { timeoutMs: 500 } } }, []);
    expect(problems.map((p) => p.key)).toEqual(['llm.limits.Bad-Task']);
  });
  it('lists unknown flags once', () => {
    expect(unknownFlags(parseChain('a::x,nothink|b::x'))).toEqual(['x']);
  });
});

describe('normalizeChain', () => {
  it.each([
    ['deepseek:deepseek-v4-flash:thinking-disabled | Anthropic', 'deepseek:deepseek-v4-flash:nothink|anthropic'],
    ['deepseek:no-thinking', 'deepseek::nothink'],
    ['deepseek:deepseek-v4-flash:json:NoThink', 'deepseek:deepseek-v4-flash:json,nothink'],
    ['deepseek::json,thinking-disabled', 'deepseek::json,nothink'],
    ['openai::json', 'openai::json'],
    ['anthropic:claude-opus-4-8|openai', 'anthropic:claude-opus-4-8|openai'],
    ['openai:json', 'openai:json'],
    ['openai:nothink', 'openai::nothink'],
    ['local:[llama3.1:8b]:thinking-disabled | anthropic', 'local:[llama3.1:8b]:nothink|anthropic'],
    ['Local:[llama3.1:8b]', 'local:[llama3.1:8b]'],
  ])('gives %s in the contract form %s', (chain, want) => {
    expect(normalizeChain(chain)).toBe(want);
    expect(CHAIN_PATTERN.test(want)).toBe(true);
  });

  it('keeps a part that is no flag in the model id and refuses the colon there', () => {
    const cases: Array<[string, string]> = [
      ['openrouter:deepseek/deepseek-r1:free', 'deepseek/deepseek-r1:free'],
      ['openrouter:deepseek/deepseek-r1:free:thinking-disabled', 'deepseek/deepseek-r1:free'],
      ['anthropic:m:bogus', 'm:bogus'],
    ];
    for (const [chain, model] of cases) {
      expect(() => normalizeChain(chain)).toThrow(expect.objectContaining({ code: 'llm.route.invalid', message: expect.stringContaining(`names model "${model}", which holds a colon`) }));
    }
  });

  it('maps every flag alias to a known flag', () => {
    for (const [alias, flag] of Object.entries(FLAG_ALIASES)) {
      expect(parseChain(normalizeChain(`deepseek:m:${alias}`))).toEqual([{ profile: 'deepseek', model: 'm', flags: [flag] }]);
    }
  });
});
