import { assert, describe, expect, it } from 'vitest';
import { BaseDriver } from '../../../src/index.mts';
import { defineContract, runContract } from '../../../src/testing/index.mts';

interface Echo {
  readonly name: string;
  readonly specVersion: string;
  readonly capabilities: ReadonlySet<string>;
  supports(cap: string): boolean;
  echo(text: string): Promise<string>;
}

class FakeEcho extends BaseDriver implements Echo {
  constructor() {
    super('fake', '1', ['upper']);
  }
  async echo(text: string): Promise<string> {
    return text;
  }
}

const suite = defineContract<Echo>('echo', '1', [
  {
    name: 'echo returns the input',
    async run(d) {
      assert.strictEqual(await d.echo('hi'), 'hi');
    },
  },
  {
    name: 'supports reports a declared capability',
    run(d) {
      assert.isTrue(d.supports('upper'));
      assert.isFalse(d.supports('lower'));
    },
  },
]);

describe('defineContract', () => {
  it('keeps the kind, the specVersion and the cases', () => {
    expect(suite.kind).toBe('echo');
    expect(suite.specVersion).toBe('1');
    expect(suite.cases).toHaveLength(2);
  });
});

runContract(suite, () => new FakeEcho());
