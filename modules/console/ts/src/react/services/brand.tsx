// The brand of the console: the sidebar, the rail, the sign-in and the status screens draw it as a
// mark and a name. A text brand gives its first letter as the mark, and a brand with a logo gives
// its image. Any other node shows as the name only, with no mark.
import { isValidElement, type ReactNode } from 'react';

/** A brand with a logo. The image is the mark beside the name, and the only part in rail mode. */
export interface ConsoleBrand {
  readonly name: string;
  /** The URL of a square logo image. */
  readonly logo: string;
}

/** The `brand` option of the console: a text, a brand with a logo, or a node. */
export type ConsoleBrandOption = ReactNode | ConsoleBrand;

function isLogoBrand(brand: ConsoleBrandOption): brand is ConsoleBrand {
  return typeof brand === 'object' && brand !== null && !isValidElement(brand) && 'logo' in brand && 'name' in brand;
}

/** The mark and the name of a brand, or null for an empty brand. */
export function brandParts(brand: ConsoleBrandOption | undefined): { mark: ReactNode; name: ReactNode } | null {
  if (brand === undefined || brand === null || brand === '' || typeof brand === 'boolean') return null;
  if (isLogoBrand(brand)) return { mark: <img className="lw-console-mark" data-logo="true" src={brand.logo} alt="" />, name: brand.name };
  if (typeof brand === 'string') {
    const mark = (
      <span className="lw-console-mark" aria-hidden="true">
        {brand.slice(0, 1).toUpperCase()}
      </span>
    );
    return { mark, name: brand };
  }
  return { mark: null, name: brand };
}
