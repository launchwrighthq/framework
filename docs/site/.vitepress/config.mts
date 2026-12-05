import { defineConfig } from 'vitepress';
import hand from '../sidebar.json' with { type: 'json' };
import reference from '../reference/sidebar.json' with { type: 'json' };

export default defineConfig({
  title: 'Launchwright',
  cleanUrls: true,
  lastUpdated: false,
  ignoreDeadLinks: false,
  themeConfig: {
    search: { provider: 'local' },
    outline: [2, 3],
    sidebar: [...hand, { text: 'Reference', items: reference }],
  },
});
