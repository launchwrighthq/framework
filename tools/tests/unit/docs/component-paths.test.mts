import { describe, expect, it } from 'vitest';
import { componentFile, componentLink } from '../../../docs/component-paths.mts';

describe('componentLink', () => {
  it('names the kit, the group and the story id', () => {
    expect(componentLink('solid', 'Section Head', 'section-head')).toBe('/components/solid/section-head/section-head');
  });
});

describe('componentFile', () => {
  it('gives the page path under the components folder', () => {
    expect(componentFile('react', 'Controls', 'button')).toBe('react/controls/button.md');
  });
});
