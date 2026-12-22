// The click rule of the scrim of a modal overlay. No DOM and no UI library, so both kits share it.

/** The part of a pointer event of either kit that the rule reads. */
export interface ScrimEvent {
  readonly target: unknown;
  readonly currentTarget: unknown;
}

export interface Scrim {
  readonly onPointerDown: (event: ScrimEvent) => void;
  readonly onClick: (event: ScrimEvent) => void;
}

/**
 * Calls `close` on a click on the scrim itself. A press that starts in the panel and ends on the
 * scrim, such as a text selection, closes nothing: the browser fires that click on the scrim.
 */
export function createScrim(close: () => void): Scrim {
  let fromPanel = false;
  return {
    onPointerDown: (event) => {
      fromPanel = event.target !== event.currentTarget;
    },
    onClick: (event) => {
      const own = event.target === event.currentTarget && !fromPanel;
      fromPanel = false;
      if (own) close();
    },
  };
}
