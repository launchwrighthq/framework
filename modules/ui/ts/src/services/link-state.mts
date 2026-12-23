// The attributes of a row or a chip that is a link.

export interface LinkTarget {
  href: string;
  target?: string | undefined;
  rel?: string | undefined;
}

export interface LinkState extends Partial<LinkTarget> {
  role?: 'link';
  'aria-disabled'?: 'true';
}

/** The address of a link. A link has no disabled state: without an address it takes no focus and goes nowhere. */
export function linkState(link: LinkTarget, disabled: boolean | undefined): LinkState {
  return disabled ? { role: 'link', 'aria-disabled': 'true' } : link;
}
