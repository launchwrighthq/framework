// The rules of the tag chip and of the button that adds a tag.
import { FOCUS_RING, type KitCssPart, layer } from './shared.mts';

export const TAG_CHIP_PART: KitCssPart = {
  name: 'tag-chip',
  components: ['tag-chip'],
  contexts: [],
  css: `.lw-tag-chip, .lw-tag-chip__add { box-sizing: border-box; display: inline-flex; align-items: center; gap: 4px; min-width: 0; max-width: 160px; height: 20px; padding: 0 6px; border-radius: 6px; font: 500 12px/1 var(--lw-font-sans); white-space: nowrap; }
.lw-tag-chip { background: var(--lw-color-surface-container-highest); color: var(--lw-color-on-surface); }
.lw-tag-chip--info { background: var(--lw-color-info-container); color: var(--lw-color-on-info-container); }
.lw-tag-chip--success { background: var(--lw-color-success-container); color: var(--lw-color-on-success-container); }
.lw-tag-chip--warning { background: var(--lw-color-warning-container); color: var(--lw-color-on-warning-container); }
.lw-tag-chip--primary { background: var(--lw-color-primary-container); color: var(--lw-color-on-primary-container); }
.lw-tag-chip__label { min-width: 0; overflow: hidden; text-overflow: ellipsis; line-height: 20px; }
.lw-tag-chip__pick, .lw-tag-chip__remove { padding: 0; border: 0; border-radius: 4px; background: none; color: inherit; font: inherit; cursor: pointer; }
.lw-tag-chip__pick { min-width: 0; overflow: hidden; text-overflow: ellipsis; line-height: 20px; }
.lw-tag-chip__remove { position: relative; display: inline-grid; flex: none; place-items: center; opacity: 0.7; }
/* The cross is 12 px. The area that takes the press is 24 px. */
.lw-tag-chip__remove::after { content: ""; position: absolute; inset: -6px; }
.lw-tag-chip__remove svg, .lw-tag-chip__add svg { flex: none; width: 12px; height: 12px; }
.lw-tag-chip__add { border: 1px dashed var(--lw-color-outline); background: none; color: var(--lw-color-on-surface-variant); cursor: pointer; }
.lw-tag-chip__add:hover:not(:disabled) { background: ${layer('hover')}; color: var(--lw-color-on-surface); }
.lw-tag-chip__pick:hover:not(:disabled) { text-decoration: underline; }
.lw-tag-chip__remove:hover:not(:disabled) { opacity: 1; }
.lw-tag-chip__pick:focus-visible, .lw-tag-chip__remove:focus-visible, .lw-tag-chip__add:focus-visible ${FOCUS_RING}
.lw-tag-chip__remove:focus-visible { opacity: 1; }
.lw-tag-chip__pick:disabled, .lw-tag-chip__remove:disabled, .lw-tag-chip__add:disabled { cursor: not-allowed; opacity: 0.5; }
`,
};
