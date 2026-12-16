import { describe, expect, it } from 'vitest';
import { siteNav } from '../../../docs/site-nav.mts';

describe('siteNav', () => {
  it('links both kit sections of the overview under Components', () => {
    expect(siteNav([])).toEqual([
      {
        text: 'Components',
        activeMatch: '^/components/',
        items: [
          { text: 'Admin kit', link: '/components/#admin-kit' },
          { text: 'Client kit', link: '/components/#client-kit' },
        ],
      },
    ]);
  });

  it('adds an Examples entry with a full page load per registry entry', () => {
    // An example app is a static build that the docs app does not render.
    expect(siteNav([{ name: 'admin', title: 'Admin example' }])[1]).toEqual({
      text: 'Examples',
      activeMatch: '^/examples/',
      items: [
        { text: 'All examples', link: '/examples/' },
        { text: 'Admin example', link: '/examples/admin/', target: '_self' },
      ],
    });
  });
});
