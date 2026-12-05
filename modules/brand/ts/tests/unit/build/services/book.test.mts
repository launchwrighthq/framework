import { STATUS_TONES } from '@launchwrighthq/ui';
import { describe, expect, it } from 'vitest';
import { bookMarkdown, brandTokens } from '../../../../src/build/index.mts';
import { brandSchema } from '../../../../src/index.mts';

const brand = brandSchema.parse({ name: 'Acme', title: 'Acme', colors: { seed: '#1f6f5c' }, seo: { description: 'Acme.' } });

describe('bookMarkdown', () => {
  it('lists each status role of the token pipeline in the palette, light and dark', () => {
    const tokens = brandTokens(brand);
    const md = bookMarkdown('acme', brand, tokens);
    for (const tone of STATUS_TONES) {
      expect(md).toContain(`| \`${tone}\` | \`${tokens.light[tone]}\` | \`${tokens.dark[tone]}\` |`);
      expect(md).toContain(`| \`on-${tone}-container\` on \`${tone}-container\` |`);
    }
  });
});
