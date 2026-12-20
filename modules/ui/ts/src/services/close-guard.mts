// The close guards of one Dialog or Sheet. A part inside the overlay, such as a form with unsaved
// changes, can ask before Escape, the close button or the scrim closes it. No DOM and no UI
// library, so both kits share it.

/** Answers true to let the overlay close. A promise holds the close until it settles. */
export type CloseGuard = () => boolean | Promise<boolean>;

export interface CloseGuards {
  /** Adds a guard. Returns the call that removes it. */
  add(guard: CloseGuard): () => void;
  /**
   * Runs the guards in the order they were added and calls `close` when each one answers true.
   * Guards that answer at once close at once. A request while a guard waits does nothing.
   */
  request(close: () => void): void;
}

async function finish(answer: Promise<boolean>, rest: CloseGuard[], close: () => void): Promise<void> {
  if (!(await answer)) return;
  for (const guard of rest) if (!(await guard())) return;
  close();
}

export function createCloseGuards(): CloseGuards {
  const guards = new Set<CloseGuard>();
  let waiting = false;
  return {
    add(guard) {
      const own = (): boolean | Promise<boolean> => guard();
      guards.add(own);
      return () => {
        guards.delete(own);
      };
    },
    request(close) {
      if (waiting) return;
      const list = [...guards];
      for (const [at, guard] of list.entries()) {
        const answer = guard();
        if (answer === false) return;
        if (answer === true) continue;
        waiting = true;
        void finish(answer, list.slice(at + 1), close).finally(() => {
          waiting = false;
        });
        return;
      }
      close();
    },
  };
}
