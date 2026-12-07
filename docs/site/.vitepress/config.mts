import { defineConfig } from 'vitepress';
import { DOCS_BASE } from '../../../tools/docs/site-url.mts';
import hand from '../sidebar.json' with { type: 'json' };
import reference from '../reference/sidebar.json' with { type: 'json' };

export default defineConfig({
  title: 'Launchwright',
  base: DOCS_BASE,
  cleanUrls: true,
  lastUpdated: false,
  ignoreDeadLinks: false,
  themeConfig: {
    socialLinks: [{ icon: 'github', link: 'https://github.com/launchwrighthq/framework' }],
    search: { provider: 'local' },
    outline: [2, 3],
    sidebar: [...hand, { text: 'Reference', items: reference }],
  },
});
