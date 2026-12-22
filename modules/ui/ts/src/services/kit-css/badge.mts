// The rules of the badge.
import type { KitCssPart } from './shared.mts';
import { pillVariants } from './tones.mts';
import { HIDDEN_TEXT } from './touch.mts';

export const BADGE_PART: KitCssPart = {
  name: 'badge',
  components: ['badge'],
  contexts: [],
  css: `.lw-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 8px;
  border-radius: var(--lw-radius-full);
  background: var(--lw-color-surface-container-highest);
  white-space: nowrap;
  color: var(--lw-color-on-surface);
  font: 500 12px/1 var(--lw-font-sans);
}
.lw-badge svg { width: 12px; height: 12px; }
.lw-badge--primary { background: var(--lw-color-primary); color: var(--lw-color-on-primary); }
.lw-badge--secondary { background: var(--lw-color-secondary-container); color: var(--lw-color-on-secondary-container); }
.lw-badge--tertiary { background: var(--lw-color-tertiary); color: var(--lw-color-on-tertiary); }
.lw-badge--error { background: var(--lw-color-danger); color: var(--lw-color-on-danger); }
.lw-badge--success { background: var(--lw-color-success); color: var(--lw-color-on-success); }
.lw-badge--warning { background: var(--lw-color-warning); color: var(--lw-color-on-warning); }
.lw-badge--info { background: var(--lw-color-info); color: var(--lw-color-on-info); }
${pillVariants('.lw-badge', ['primary', 'secondary', 'tertiary', 'success', 'warning', 'error', 'info'])}
.lw-badge--sm { height: 16px; padding: 0 6px; font-size: 11px; }
.lw-badge--dot { position: relative; flex: none; width: 8px; height: 8px; padding: 0; }
.lw-badge--dot.lw-badge--sm { width: 6px; height: 6px; }
.lw-badge__text ${HIDDEN_TEXT}
`,
};
