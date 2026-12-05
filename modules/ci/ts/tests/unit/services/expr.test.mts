import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { conditionSource, evaluate, interpolate, looseEquals, parseExpression, type Scope } from '../../../src/index.mts';

const scope = (contexts: Record<string, unknown> = {}, failed = false): Scope => ({
  contexts: {
    github: { ref: 'refs/heads/main', event_name: 'push', base_ref: '' },
    env: { NAME: 'lw' },
    secrets: { TOKEN: 's3cr3t' },
    matrix: { size: 'small' },
    ...contexts,
  },
  status: { success: () => !failed, failure: () => failed },
});

const run = (src: string, s: Scope = scope()): unknown => evaluate(parseExpression(src), s);

describe('the expression subset', () => {
  it('reads github, env, secrets and matrix, with keys in any case', () => {
    expect(run('github.ref')).toBe('refs/heads/main');
    expect(run('env.NAME')).toBe('lw');
    expect(run('secrets.token')).toBe('s3cr3t');
    expect(run("matrix['size']")).toBe('small');
    expect(run('github.nothing')).toBeNull();
  });

  it('compares like Actions: text without case, mixed types as numbers', () => {
    expect(run("github.event_name == 'PUSH'")).toBe(true);
    expect(looseEquals('1', 1)).toBe(true);
    expect(looseEquals(null, 0)).toBe(true);
    expect(run("!(github.event_name != 'push')")).toBe(true);
  });

  it('&& and || return an operand, as Actions does', () => {
    expect(run("github.event_name == 'pull_request' && 'pr' || 'other'")).toBe('other');
    expect(run("github.base_ref || 'main'")).toBe('main');
  });

  it('has contains, startsWith, format, toJSON and fromJSON', () => {
    expect(run("contains('Hello world', 'WORLD')")).toBe(true);
    expect(run("contains(fromJSON('[\"a\",\"b\"]'), 'b')")).toBe(true);
    expect(run("contains(fromJSON('[1,2]'), 3)")).toBe(false);
    expect(run("startsWith(github.ref, 'refs/heads/')")).toBe(true);
    expect(run("format('{0}-{1} {{x}}', 'a', 2)")).toBe('a-2 {x}');
    expect(run('toJSON(matrix)')).toBe('{\n  "size": "small"\n}');
    expect(run("fromJSON('{\"n\": 3}').n")).toBe(3);
  });

  it('has success(), failure() and always()', () => {
    expect(run('success()')).toBe(true);
    expect(run('failure()', scope({}, true))).toBe(true);
    expect(run('always()', scope({}, true))).toBe(true);
  });

  it('refuses what is outside the subset', () => {
    const sources = ['cancelled()', "hashFiles('**/x')", 'a < b', "endsWith('a', 'b')", '', "'open"];
    const refused = sources.filter((src) => {
      try {
        parseExpression(src);
        return false;
      } catch (err) {
        if (err instanceof LaunchwrightError) return true;
        throw err;
      }
    });
    expect(refused).toEqual(sources);
    expect(() => run('vars.X')).toThrow(/unknown context: vars/);
    expect(() => parseExpression('contains(a)')).toThrow(/takes 2 arguments/);
  });

  it('interpolates text and strips one ${{ }} wrapper from an if', () => {
    expect(interpolate('hi ${{ env.NAME }} on ${{ matrix.size }}', scope())).toBe('hi lw on small');
    expect(() => interpolate('${{ matrix }}', scope())).toThrow(/toJSON/);
    expect(conditionSource("${{ github.ref == 'x' }}")).toBe("github.ref == 'x'");
  });

  it('evaluates the BASE expression of the gate stub for a pull request and a push', () => {
    const src = "github.event_name == 'pull_request' && format('origin/{0}', github.base_ref) || ''";
    expect(run(src, scope({ github: { event_name: 'pull_request', base_ref: 'main' } }))).toBe('origin/main');
    expect(run(src)).toBe('');
  });
});
