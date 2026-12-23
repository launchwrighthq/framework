import { describe, expect, expectTypeOf, it } from 'vitest';
import card from '../../support/css/card.module.css';

describe('the CSS import type of the kit', () => {
  it('gives the class names of a CSS module of a project', () => {
    expectTypeOf(card).toEqualTypeOf<{ readonly [name: string]: string }>();
    expect(card.card).toContain('card');
  });
});
