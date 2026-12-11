// The one model match of the rate lists and the model lists.
import { describe, expect, it } from 'vitest';
import { listsModel, matchModel } from '../../../src/services/model-match.mts';

const ids = ['claude-opus-5', 'claude-opus-5-5', '*'];
const byId = (id: string): string => id;

describe('matchModel', () => {
  it('takes the exact id before a longer contained id', () => {
    expect(matchModel(ids, 'claude-opus-5', byId)).toBe('claude-opus-5');
  });

  it('takes the longest id that a prefixed and dated model id contains', () => {
    expect(matchModel(ids, 'us.anthropic.claude-opus-5-5-20261103', byId)).toBe('claude-opus-5-5');
  });

  it('takes the star entry when no id matches', () => {
    expect(matchModel(ids, 'gpt-5', byId)).toBe('*');
    expect(matchModel(['claude-opus-5'], 'gpt-5', byId)).toBeUndefined();
  });
});

describe('listsModel', () => {
  it('names a Bedrock model id that contains a listed id', () => {
    expect(listsModel(['claude-sonnet-5-5'], 'anthropic.claude-sonnet-5-5')).toBe(true);
    expect(listsModel(['claude-sonnet-5-5'], 'claude-sonnet-5')).toBe(false);
  });
});
