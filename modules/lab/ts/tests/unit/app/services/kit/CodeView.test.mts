import { describe, expect, it } from 'vitest';
import { jsxTokens } from '../../../../../src/app/services/kit/CodeView.tsx';

describe('jsxTokens', () => {
  it('splits JSX into tags, attribute names, strings, braces and text', () => {
    expect(jsxTokens('<Button variant="danger" items={[1]}>Go</Button>').map((t) => `${t.kind}:${t.text}`)).toEqual([
      'tag:<Button',
      'text: ',
      'attr:variant',
      'text:=',
      'string:"danger"',
      'text: ',
      'attr:items',
      'text:=',
      'brace:{',
      'text:[1]',
      'brace:}',
      'tag:>',
      'text:Go',
      'tag:</Button',
      'tag:>',
    ]);
  });
});
