// The roles of the app sidebar and their default colours, a dark column in both modes. No kernel
// import, so a browser bundle can take them from the kits.

/** Every sidebar role, as its CSS name. The order is the order of the CSS output. */
export const SIDEBAR_ROLES = ['background', 'foreground', 'strong', 'muted', 'border', 'hover', 'active', 'pressed', 'accent', 'scrollbar'] as const;
export type SidebarRole = (typeof SIDEBAR_ROLES)[number];

/** Each sidebar role as a CSS colour: a hex, or an expression such as `color-mix()` or `var()`. */
export type SidebarColors = Readonly<Record<SidebarRole, string>>;

/**
 * The default colours of both modes. `strong` is the brand, the operator name and a hovered entry,
 * `active` the ground of the lit entry, `pressed` a button during a press. The accent mixes toward
 * `strong`, so it stays readable on a light sidebar too.
 */
export const SIDEBAR_COLORS: SidebarColors = {
  background: '#0f0f0f',
  foreground: '#d4d4d4',
  strong: '#ffffff',
  muted: '#8f8f8f',
  border: '#222222',
  hover: '#1b1b1b',
  active: '#1a1a1a',
  pressed: '#242424',
  accent: 'color-mix(in srgb, var(--lw-color-primary) 72%, var(--lw-sidebar-strong))',
  scrollbar: '#333333',
};
