// The rules of the status badge.
import type { KitCssPart } from './shared.mts';
import { pillVariants } from './tones.mts';

export const STATUS_BADGE_PART: KitCssPart = {
  name: 'status-badge',
  components: ['status-badge'],
  contexts: [],
  css: `.lw-status-badge { display: inline-flex; align-items: center; gap: 6px; font: 500 12px/1 var(--lw-font-sans); color: var(--lw-color-on-surface); }
.lw-status-badge__dot { width: 8px; height: 8px; border-radius: var(--lw-radius-full); background: var(--lw-color-outline); }
.lw-status-badge--success .lw-status-badge__dot { background: var(--lw-color-success); }
.lw-status-badge--warning .lw-status-badge__dot { background: var(--lw-color-warning); }
.lw-status-badge--error .lw-status-badge__dot { background: var(--lw-color-danger); }
.lw-status-badge--info .lw-status-badge__dot { background: var(--lw-color-info); }
.lw-status-badge--pill { height: 20px; padding: 0 8px; border-radius: var(--lw-radius-full); white-space: nowrap; }
${pillVariants('.lw-status-badge', ['success', 'warning', 'error', 'info'])}
.lw-status-badge--solid > .lw-status-badge__dot { background: currentColor; }
.lw-status-badge--sm { gap: 4px; font-size: 11px; }
.lw-status-badge--sm.lw-status-badge--pill { height: 16px; padding: 0 6px; }
.lw-status-badge--sm > .lw-status-badge__dot { width: 6px; height: 6px; }
`,
};
