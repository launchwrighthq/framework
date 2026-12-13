// The buttons of a page in the page title row. A page renders `<PageActions>` in its body, so the
// buttons keep the page's state and handlers, and a portal draws them on the title line.
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';

export interface PageActionsSlot {
  /** The element of the actions slot, or null until the title row draws it. */
  target: HTMLElement | null;
  /** Asks the title row for the slot. Returns the release function. */
  claim(): () => void;
}

export const PageActionsContext = createContext<PageActionsSlot | null>(null);

/** The slot state of the title row: `wanted` is true while a `PageActions` is mounted. */
export function usePageActionsSlot(): { slot: PageActionsSlot; wanted: boolean; setTarget: (el: HTMLElement | null) => void } {
  const [claims, setClaims] = useState(0);
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const claim = useCallback(() => {
    setClaims((n) => n + 1);
    return () => setClaims((n) => n - 1);
  }, []);
  const slot = useMemo(() => ({ target, claim }), [target, claim]);
  return { slot, wanted: claims > 0, setTarget };
}

/** Draws its children in the actions slot of the page title row. Outside the shell it draws them in place. */
export function PageActions({ children }: { children: ReactNode }): ReactNode {
  const slot = useContext(PageActionsContext);
  const claim = slot?.claim;
  useEffect(() => claim?.(), [claim]);
  if (slot === null) return children;
  return slot.target === null ? null : createPortal(children, slot.target);
}
