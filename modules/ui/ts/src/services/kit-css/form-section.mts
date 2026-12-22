// The rules of the form section.
import type { KitCssPart } from './shared.mts';

// At most two columns: a column is half the row, and 220 px at least.
const twoColumns = (gap: string): string => `repeat(auto-fill, minmax(min(100%, max(220px, (100% - ${gap}) / 2)), 1fr))`;

export const FORM_SECTION_PART: KitCssPart = {
  name: 'form-section',
  components: ['form-section'],
  contexts: [],
  css: `.lw-form-section { box-sizing: border-box; min-width: 0; font: 14px/1.5 var(--lw-font-sans); color: var(--lw-color-on-surface); }
.lw-form-section__head { display: flex; align-items: center; gap: 6px; min-height: 20px; margin-bottom: 8px; }
.lw-form-section__title { margin: 0; font-size: 14px; font-weight: 500; line-height: 20px; }
.lw-form-section__action { display: flex; align-items: center; gap: 8px; margin-inline-start: auto; color: var(--lw-color-on-surface-variant); font-size: 12px; }
.lw-form-section__body { box-sizing: border-box; display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; padding: 16px; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-sm); }
.lw-form-section__body[data-columns="2"] { grid-template-columns: ${twoColumns('16px')}; }
.lw-form-section__body > [data-wide="true"] { grid-column: 1 / -1; }
.lw-form-section--card { border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-md); background: var(--lw-color-surface-container-lowest); box-shadow: var(--lw-shadow-card); }
.lw-form-section--card > .lw-form-section__head { box-sizing: border-box; min-height: 60px; margin: 0; padding: 12px 24px; border-bottom: 1px solid var(--lw-color-outline-variant); }
.lw-form-section--card > .lw-form-section__head > .lw-form-section__title { font-size: 18px; line-height: 1.3; }
.lw-form-section--card > .lw-form-section__body { gap: 20px; padding: 20px 24px 24px; border: 0; border-radius: 0; }
.lw-form-section--card > .lw-form-section__body[data-columns="2"] { grid-template-columns: ${twoColumns('20px')}; }
`,
};
