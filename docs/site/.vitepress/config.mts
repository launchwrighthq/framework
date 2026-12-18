import { defineConfig } from 'vitepress';
import { DOCS_BASE } from '../../../tools/docs/site-url.mts';
import components from '../components/sidebar.json' with { type: 'json' };
import examples from '../examples/sidebar.json' with { type: 'json' };
import hand from '../sidebar.json' with { type: 'json' };
import reference from '../reference/sidebar.json' with { type: 'json' };
import nav from './nav.json' with { type: 'json' };

export default defineConfig({
  title: 'Launchwright',
  base: DOCS_BASE,
  cleanUrls: true,
  lastUpdated: false,
  ignoreDeadLinks: false,
  themeConfig: {
    nav,
    socialLinks: [{ icon: 'github', link: 'https://github.com/launchwrighthq/framework' }],
    search: { provider: 'local' },
    outline: [2, 3],
    sidebar: {
      '/components/': components,
      '/examples/': examples,
      '/': [...hand, { text: 'Reference', items: reference }],
    },
  },
});
