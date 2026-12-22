// The rules of the page header.
import type { KitCssPart } from './shared.mts';

export const PAGE_HEADER_PART: KitCssPart = {
  name: 'page-header',
  components: ['page-header'],
  contexts: [],
  css: `.lw-page-header { position: relative; display: flex; flex-wrap: wrap; align-items: flex-end; gap: 16px; margin-bottom: 0; font-family: var(--lw-font-sans); color: var(--lw-color-on-surface); }
.lw-page-header__titles { flex: 1 1 240px; min-width: 0; }
.lw-page-header__heading { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 14px; }
/* Under a breadcrumb. */
.lw-page-header__heading:not(:first-child) { margin-top: 14px; }
.lw-page-header__title { min-width: 0; margin: 0; font-size: 28px; font-weight: 500; line-height: 34px; overflow-wrap: anywhere; }
.lw-page-header__description { margin: 4px 0 0; color: var(--lw-color-on-surface-variant); }
.lw-page-header__actions { display: flex; flex-wrap: wrap; gap: 8px; }
/* Over the padding of the page, so the header keeps its place while the bar shows. */
.lw-page-header__progress { position: absolute; inset: -10px 0 auto; height: 2px; overflow: hidden; border-radius: var(--lw-radius-full); background: color-mix(in srgb, var(--lw-color-primary) 20%, transparent); }
.lw-page-header__progress::after { content: ""; position: absolute; inset: 0 auto 0 0; width: 30%; background: var(--lw-color-primary); animation: lw-page-progress 1.1s ease-in-out infinite; }
@keyframes lw-page-progress { from { transform: translateX(-100%); } to { transform: translateX(340%); } }
@media (prefers-reduced-motion: reduce) {
  .lw-page-header__progress::after { width: 100%; animation: none; }
}
`,
};
