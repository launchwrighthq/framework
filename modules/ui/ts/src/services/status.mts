// The status tones of the token set: the colours that mean good, needs care, failed and a note,
// in every theme. `scheme.mts` builds their roles and `contrast.mts` checks them.

/** The status tones. Each one has four roles: `<tone>`, `on-<tone>`, `<tone>-container` and `on-<tone>-container`. */
export const STATUS_TONES = ['success', 'warning', 'danger', 'info'] as const;
export type StatusRoleTone = (typeof STATUS_TONES)[number];

/**
 * The base colour of each status tone. The pipeline keeps its hue and chroma in every theme, so a
 * status keeps its meaning, and takes the tones from the mode and the contrast level.
 */
export const STATUS_BASES: Readonly<Record<StatusRoleTone, string>> = {
  success: '#197b35',
  warning: '#926200',
  danger: '#ce1e1e',
  info: '#1d63c8',
};

/** The status roles, four per tone, in the order of the CSS output. */
export const STATUS_ROLES = STATUS_TONES.flatMap((tone) => [tone, `on-${tone}`, `${tone}-container`, `on-${tone}-container`] as const);
export type StatusRole = (typeof STATUS_ROLES)[number];
