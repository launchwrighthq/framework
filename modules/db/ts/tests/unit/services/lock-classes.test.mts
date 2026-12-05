import { describe, expect, it } from 'vitest';
import { checkLockClasses, LOCK_CLASSES, lockClass, MIGRATION_LOCK, readLockClasses } from '../../../src/index.mts';

describe('LOCK_CLASSES', () => {
  it('gives every lock class a number of its own', () => {
    const numbers = Object.values(LOCK_CLASSES);
    expect(new Set(numbers).size).toBe(numbers.length);
  });

  it('keeps the payments and notify classes on separate numbers', () => {
    const payments = [lockClass('payments.proof'), lockClass('payments.charge')];
    expect(payments).not.toContain(lockClass('notify.dedupe'));
    expect(payments).not.toContain(lockClass('notify.cap'));
  });
});

describe('checkLockClasses', () => {
  it('refuses two classes that share one number', () => {
    expect(() => checkLockClasses({ 'payments.proof': 7, 'notify.dedupe': 7 })).toThrow(
      expect.objectContaining({ code: 'db.lock.duplicate', context: { number: 7, classes: ['payments.proof', 'notify.dedupe'] } }),
    );
  });

  it('refuses a class name without a module part', () => {
    expect(() => checkLockClasses({ dedupe: 7 })).toThrow(expect.objectContaining({ code: 'db.lock.invalid' }));
  });

  it('refuses a number outside the int4 range', () => {
    expect(() => checkLockClasses({ 'notify.cap': 2 ** 31 })).toThrow(expect.objectContaining({ code: 'db.lock.invalid' }));
  });
});

describe('readLockClasses', () => {
  it('names the file when the registry file is missing', () => {
    const file = new URL('file:///lw-no-such-folder/lock-classes.json');
    expect(() => readLockClasses(file)).toThrow(expect.objectContaining({ code: 'db.lock.read', context: { file: file.href } }));
  });
});

describe('lockClass', () => {
  it('returns the number that the migration runner locks', () => {
    expect(lockClass('db.migration')).toBe(MIGRATION_LOCK);
  });

  it('throws for a class name the registry lacks', () => {
    expect(() => lockClass('notify.unknown')).toThrow(expect.objectContaining({ code: 'db.lock.unknown' }));
  });
});
