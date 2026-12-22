import { describe, expect, it } from 'vitest';
import { TAG_TONES, tagTone } from '../../../src/services/tag-tone.mts';

describe('tagTone', () => {
  it('spreads a list of tags over every tone', () => {
    const tones = new Set(Array.from({ length: 60 }, (_, i) => tagTone(`tag ${i}`)));
    expect([...tones].sort()).toEqual([...TAG_TONES].sort());
  });

  it('keeps the tone of a tag between releases', () => {
    expect(['vip', 'retainer', 'wholesale'].map(tagTone)).toEqual(['success', 'primary', 'info']);
  });
});
