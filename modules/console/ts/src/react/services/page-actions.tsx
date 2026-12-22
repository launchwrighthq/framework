// The slots of a page in the shell. A page renders `<PageActions>` in its body, so the buttons keep
// the page's state and handlers, and a portal draws them on the title line. `<HeaderSlot>` does the
// same for live counters in the header, and `PageHeadContext` lets a page set its own title.
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';

export interface PageActionsSlot {
  /** The element of the slot, or null until the shell draws it. */
  target: HTMLElement | null;
  /** Asks the shell for the slot. Returns the release function. */
  claim(): () => void;
}

export const PageActionsContext = createContext<PageActionsSlot | null>(null);

/** The slot of the header, before the header items of the modules. */
export const HeaderSlotContext = createContext<PageActionsSlot | null>(null);

/** One step of the breadcrumb between the lit entry and the page title, for example the list of a record. */
export interface PageCrumb {
  label: string;
  /** The console path that the crumb opens. Absent: plain text. */
  to?: string | undefined;
}

/** The parts of the title row that a page sets. A title or a description replaces the one of the meta. */
export interface PageHead {
  crumbs?: readonly PageCrumb[] | undefined;
  title?: string | undefined;
  description?: string | undefined;
  /** The number after the title. Null draws a placeholder until the first answer. */
  count?: number | null | undefined;
  /** The unit of the count for assistive technology. Default: the title in lower case. */
  countLabel?: string | undefined;
}

/** Sets the head of the title row, or clears it with null. Null outside the shell. */
export const PageHeadContext = createContext<((head: PageHead | null) => void) | null>(null);

/** The state of one slot: `wanted` is true while a portal of the slot is mounted. */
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

/** Draws the children in the slot, or in place with no slot. */
function SlotPortal({ slot, children }: { slot: PageActionsSlot | null; children: ReactNode }): ReactNode {
  const claim = slot?.claim;
  useEffect(() => claim?.(), [claim]);
  if (slot === null) return children;
  return slot.target === null ? null : createPortal(children, slot.target);
}

/** Draws its children in the actions slot of the page title row. Outside the shell it draws them in place. */
export function PageActions({ children }: { children: ReactNode }): ReactNode {
  return <SlotPortal slot={useContext(PageActionsContext)}>{children}</SlotPortal>;
}

/** Draws its children in the header, for example `HeaderCounter`s of the page. Outside the shell it draws them in place. */
export function HeaderSlot({ children }: { children: ReactNode }): ReactNode {
  return <SlotPortal slot={useContext(HeaderSlotContext)}>{children}</SlotPortal>;
}
