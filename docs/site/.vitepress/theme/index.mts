import type { Theme } from 'vitepress';
import DefaultTheme from 'vitepress/theme';
import KitExample from './KitExample.vue';
import KitGallery from './KitGallery.vue';
import './brand.css';

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component('KitExample', KitExample);
    app.component('KitGallery', KitGallery);
  },
} satisfies Theme;
