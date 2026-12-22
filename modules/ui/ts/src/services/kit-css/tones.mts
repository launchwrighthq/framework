// The soft, solid and outline fills of a pill in each tone, for the badge and the status badge.

/** The colour role of each tone. */
const ROLES = { primary: 'primary', secondary: 'secondary', tertiary: 'tertiary', success: 'success', warning: 'warning', error: 'danger', info: 'info' } as const;
export type PillTone = keyof typeof ROLES;

const color = (role: string): string => `var(--lw-color-${role})`;
const fill = (background: string, ink: string): string => `{ background: ${background}; color: ${ink}; }`;
// An inset line keeps the height of a pill with no border.
const line = (ink: string, edge: string): string => `{ background: transparent; color: ${ink}; box-shadow: inset 0 0 0 1px color-mix(in srgb, ${edge} 50%, transparent); }`;

/** The rules of `<base>--soft`, `<base>--solid` and `<base>--outline` for neutral and for `tones`. */
export function pillVariants(base: string, tones: readonly PillTone[]): string {
  const muted = color('on-surface-variant');
  const rules = [
    `${base}--soft${base}--neutral ${fill(color('surface-container-highest'), color('on-surface'))}`,
    `${base}--solid${base}--neutral ${fill(muted, color('surface-container-lowest'))}`,
    `${base}--outline${base}--neutral ${line(color('on-surface'), muted)}`,
  ];
  for (const tone of tones) {
    const role = ROLES[tone];
    rules.push(
      `${base}--soft${base}--${tone} ${fill(color(`${role}-container`), color(`on-${role}-container`))}`,
      `${base}--solid${base}--${tone} ${fill(color(role), color(`on-${role}`))}`,
      `${base}--outline${base}--${tone} ${line(color(role), color(role))}`,
    );
  }
  return rules.join('\n');
}
