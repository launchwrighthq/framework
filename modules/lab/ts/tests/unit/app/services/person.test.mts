import { describe, expect, it } from 'vitest';
import { PERSON_PATTERN, PERSON_KEY, readPerson, savePerson } from '../../../../src/app/services/person.mts';
import { PERSON_RE } from '../../../../src/services/answer.mts';

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (i) => [...values.keys()][i] ?? null,
    removeItem: (key) => void values.delete(key),
    setItem: (key, value) => void values.set(key, value),
  };
}

function windowWith(storage: Storage): Window {
  return { localStorage: storage } as unknown as Window;
}

function refusingWindow(): Window {
  return Object.defineProperty({}, 'localStorage', {
    get() {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    },
  }) as Window;
}

describe('PERSON_PATTERN', () => {
  it('matches the person rule of the answer schema', () => {
    expect(PERSON_PATTERN.source).toBe(PERSON_RE.source);
  });
});

describe('savePerson', () => {
  it('keeps the name in localStorage under the shared key', () => {
    const storage = memoryStorage();
    expect(savePerson(windowWith(storage), 'ops')).toBe(true);
    expect(storage.getItem(PERSON_KEY)).toBe('ops');
    expect(readPerson(windowWith(storage))).toBe('ops');
  });

  it('refuses a name that is not one path segment', () => {
    const storage = memoryStorage();
    expect(savePerson(windowWith(storage), '../ops')).toBe(false);
    expect(storage.getItem(PERSON_KEY)).toBeNull();
  });

  it('keeps the name for the page when the browser refuses storage', () => {
    const win = refusingWindow();
    expect(savePerson(win, 'ann')).toBe(true);
    expect(readPerson(win)).toBe('ann');
  });
});

describe('readPerson', () => {
  it('ignores a stored name that the answer schema refuses', () => {
    const storage = memoryStorage();
    storage.setItem(PERSON_KEY, 'two words');
    expect(readPerson(windowWith(storage))).toBeNull();
  });
});
