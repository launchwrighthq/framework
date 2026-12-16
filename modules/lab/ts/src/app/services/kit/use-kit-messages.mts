// The messages of the Kit frames: the story list of each kit, the action log, the last error, and
// a story that a gallery tile asks to open.
import { useEffect, useRef, useState } from 'react';
import { isFrameMessage, type UiKitName } from '../../../services/kit-protocol.mts';
import type { Catalogues } from './kit-view.mts';

/** The most action calls that the log keeps. */
export const ACTION_LOG_MAX = 20;

export interface ActionCall {
  story: string;
  name: string;
  args: string;
}

export interface KitMessages {
  catalogues: Catalogues;
  actions: ActionCall[];
  /** The last error of a frame, until the next render. */
  error: string | undefined;
  clearActions(): void;
}

/** `onOpen` gets the story id of a gallery tile that a person clicked. */
export function useKitMessages(win: Window, onOpen: (story: string) => void): KitMessages {
  const [catalogues, setCatalogues] = useState<Catalogues>({});
  const [actions, setActions] = useState<ActionCall[]>([]);
  const [error, setError] = useState<string | undefined>(undefined);
  const open = useRef(onOpen);
  open.current = onOpen;

  useEffect(() => {
    const onMessage = (event: MessageEvent<unknown>): void => {
      if (event.origin !== win.location.origin || !isFrameMessage(event.data)) return;
      const message = event.data;
      if (message.type === 'catalogue') {
        const kit: UiKitName = message.kit;
        setCatalogues((old) => (old[kit] === undefined ? { ...old, [kit]: { stories: message.stories, faults: message.faults } } : old));
      } else if (message.type === 'action') {
        setActions((old) => [{ story: message.story, name: message.name, args: message.args }, ...old].slice(0, ACTION_LOG_MAX));
      } else if (message.type === 'error') {
        setError(message.message);
      } else if (message.type === 'rendered') {
        setError(undefined);
      } else if (message.type === 'open') {
        open.current(message.story);
      }
    };
    win.addEventListener('message', onMessage);
    return () => win.removeEventListener('message', onMessage);
  }, [win]);

  return { catalogues, actions, error, clearActions: () => setActions([]) };
}
