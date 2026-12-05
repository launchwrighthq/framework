// The secret words and the project lists of `secrets.redact`. The word rule is in `redact.mts`.
import { LaunchwrightError } from './errors.mts';
import { type KeyMatcherOptions, keyMatcher, keyWords } from './redact.mts';

export { type KeyMatcherOptions, keyMatcher, keyWords } from './redact.mts';

/** A key with one of these words or its plural, in any case, is secret. Python twin: `SECRET_WORDS`. */
export const SECRET_WORDS = ['password', 'secret', 'token', 'key', 'authorization'] as const;

/** Matches one word of a key that is secret: a secret word, or the word with `s`. */
export const SECRET_KEY_PATTERN = new RegExp(`^(?:${SECRET_WORDS.join('|')})s?$`, 'i');

/** The project lists of config `secrets.redact`. Python twin: `RedactLists`. */
export interface RedactLists {
  /** Terms that every redaction adds to its own terms. */
  readonly words: readonly string[];
  /** Whole keys that the word rule of every redaction leaves out. */
  readonly allow: readonly string[];
}

// One value per process. It comes from config only, so every replica sets the same lists at boot.
let lists: RedactLists = { words: [], allow: [] };

/**
 * Sets the project lists. The secrets provider calls it at register with config `secrets.redact`;
 * a missing list becomes empty. Throws `kernel.redact.word` for a word without a letter or a digit.
 */
export function setRedactLists(next: Partial<RedactLists>): void {
  const words = [...(next.words ?? [])];
  const bad = words.find((w) => keyWords(w).length === 0);
  if (bad !== undefined) {
    throw new LaunchwrightError('kernel.redact.word', `The redact word "${bad}" has no letter or digit. Remove it from secrets.redact.words.`, {
      context: { word: bad },
    });
  }
  lists = { words, allow: [...(next.allow ?? [])] };
}

/** The project lists that `setRedactLists` set last. */
export function redactLists(): RedactLists {
  return lists;
}

/**
 * `keyMatcher` of `terms` plus the project words, with `opts.allow` plus the project allow keys.
 * It reads the project lists at each call, so a matcher made before boot follows them.
 * Python twin: `redact_matcher`.
 */
export function redactMatcher(terms: readonly string[], opts: KeyMatcherOptions = {}): (key: string) => boolean {
  let built: { from: RedactLists; matches: (key: string) => boolean } | undefined;
  return (key) => {
    if (built?.from !== lists) {
      built = { from: lists, matches: keyMatcher([...terms, ...lists.words], { allow: [...(opts.allow ?? []), ...lists.allow] }) };
    }
    return built.matches(key);
  };
}
