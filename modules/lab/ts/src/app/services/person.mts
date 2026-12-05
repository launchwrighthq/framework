// The name of the person who answers. The browser keeps it in localStorage under one key that the
// app and the page SDK share. A browser that refuses storage keeps the name for the page only.

export const PERSON_KEY = 'lab.person';
/** The `person` rule of the answer schema: one path segment of `answers/`. */
export const PERSON_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;

let pageOnly: string | null = null;

function storageOf(win: Window): Storage | null {
  try {
    return win.localStorage;
  } catch (err) {
    if (err instanceof DOMException) return null;
    throw err;
  }
}

export function readPerson(win: Window): string | null {
  const storage = storageOf(win);
  const stored = storage ? storage.getItem(PERSON_KEY) : pageOnly;
  return stored && PERSON_PATTERN.test(stored) ? stored : null;
}

/** Keeps `name` and returns true, or returns false for a name that the answer schema refuses. */
export function savePerson(win: Window, name: string): boolean {
  if (!PERSON_PATTERN.test(name)) return false;
  pageOnly = name;
  try {
    storageOf(win)?.setItem(PERSON_KEY, name);
  } catch (err) {
    if (!(err instanceof DOMException)) throw err;
  }
  return true;
}
