import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DisposableDomains, domainOf, isDisposable, renderList, withParents } from '../../../src/index.mts';

describe('the bundled list', () => {
  it('isDisposable checks the domain and its parents, never a bare TLD', () => {
    expect(isDisposable('mailinator.com')).toBe(true);
    expect(isDisposable('Mailinator.COM.')).toBe(true);
    expect(isDisposable('inbox.mailinator.com')).toBe(true);
    expect(isDisposable('gmail.com')).toBe(false);
    expect(isDisposable('com')).toBe(false);
    expect(isDisposable('')).toBe(false);
  });
});

describe('DisposableDomains', () => {
  it('adds extra domains and lets allowed domains and their subdomains through', () => {
    const d = new DisposableDomains({ extra: ['spam.example'], allow: ['mailinator.com'] });
    expect(d.isDisposable('a.spam.example')).toBe(true);
    expect(d.isDisposable('mailinator.com')).toBe(false);
    expect(d.isDisposable('x.mailinator.com')).toBe(false);
    expect(d.isDisposableEmail('Ann@Guerrillamail.com ')).toBe(true);
    expect(d.isDisposableEmail('no-at-sign')).toBe(false);
  });

  it('reads a project file instead of the bundled list, and names a file it cannot read', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-abuse-list-'));
    writeFileSync(join(dir, 'list.txt'), '# mine\nthrowaway.test\n\n');
    const d = new DisposableDomains({ file: join(dir, 'list.txt') });
    expect(d.isDisposable('throwaway.test')).toBe(true);
    expect(d.isDisposable('mailinator.com')).toBe(false);
    expect(d.size).toBe(1);
    const missing = new DisposableDomains({ file: join(dir, 'none.txt') });
    expect(() => missing.isDisposable('a.b')).toThrow(expect.objectContaining({ code: 'abuse.disposable.read' }));
  });

  it('gives the domain of an address and the parents of a domain', () => {
    expect(domainOf(' Ann@Mail.Example.COM ')).toBe('mail.example.com');
    expect(domainOf('a@b@c.org')).toBe('c.org');
    expect(domainOf('nope')).toBe('');
    expect(withParents('a.b.c.d')).toEqual(['a.b.c.d', 'b.c.d', 'c.d']);
  });
});

describe('renderList', () => {
  it('writes a header, then each domain once, sorted', () => {
    const text = renderList('# upstream\nB.example\na.example\nb.example\n\n', 'https://lists.example/x.conf', 2);
    expect(text.split('\n')).toEqual([
      '# Disposable email domains, from the public disposable-email-domains list (CC0).',
      '# Source: https://lists.example/x.conf',
      '# Written by `lw abuse disposable update`. Do not edit by hand.',
      'a.example',
      'b.example',
      '',
    ]);
  });

  it('refuses a line that is not a domain and a list that is too short', () => {
    expect(() => renderList('a.example\n<html>\n', 's', 1)).toThrow(expect.objectContaining({ code: 'abuse.disposable.invalid' }));
    expect(() => renderList('a.example\n', 's', 2)).toThrow(expect.objectContaining({ code: 'abuse.disposable.short' }));
  });
});
