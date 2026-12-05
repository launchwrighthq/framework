// The input and the measure that every order of this experiment shares.

export interface Note {
  id: string;
  title: string;
  words: number;
  /** The day the note was written, `YYYY-MM-DD`. */
  createdAt: string;
  /** How many times people opened the note. */
  opens: number;
}

export interface RankingInput {
  'notes.json': Note[];
}

const DAY_MS = 86_400_000;
const TOP = 3;

/** Days from `day` to the newest note of `notes`, at least 1. */
export function ageDays(day: string, notes: readonly Note[]): number {
  const newest = Math.max(...notes.map((n) => Date.parse(n.createdAt)));
  return Math.max(1, Math.round((newest - Date.parse(day)) / DAY_MS) + 1);
}

/** The rows in `ordered` order, and two metrics of the top three: the opens and the notes of the last week. */
export function ranked(ordered: readonly Note[]): { rows: Array<Note & { rank: number }>; metrics: Record<string, number> } {
  const rows = ordered.map((note, i) => ({ rank: i + 1, ...note }));
  const top = rows.slice(0, TOP);
  return {
    rows,
    metrics: {
      opensInTop3: top.reduce((sum, n) => sum + n.opens, 0),
      newInTop3: top.filter((n) => ageDays(n.createdAt, ordered) <= 7).length,
    },
  };
}
