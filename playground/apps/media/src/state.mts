// The reader's state in this browser tab: saved stories, watch history and the coin balance. The
// template keeps it in memory, so a reload starts empty. A product reads it from its API.
import { createSignal } from 'solid-js';

export interface HistoryEntry {
  id: string;
  /** The last episode that the reader opened. */
  episode: number;
}

const [saved, setSaved] = createSignal<readonly string[]>([]);
const [coins, setCoins] = createSignal(120);
const [claimed, setClaimed] = createSignal<readonly string[]>([]);

export const HISTORY: readonly HistoryEntry[] = [
  { id: 'glass-city', episode: 6 },
  { id: 'quiet-harbor', episode: 11 },
  { id: 'paper-moons', episode: 2 },
];

export { claimed, coins, saved };

export function isSaved(id: string): boolean {
  return saved().includes(id);
}

/** Saves the story, or removes it when it is saved. */
export function toggleSaved(id: string): void {
  setSaved((ids) => (ids.includes(id) ? ids.filter((s) => s !== id) : [id, ...ids]));
}

/** Adds the coins of a reward once. */
export function claimReward(id: string, amount: number): void {
  if (claimed().includes(id)) return;
  setClaimed((ids) => [...ids, id]);
  setCoins((c) => c + amount);
}
