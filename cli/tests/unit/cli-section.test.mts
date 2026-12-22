import { describe, expect, it } from 'vitest';
import { parseCliSection } from '../../src/cli-section.mts';

describe('parseCliSection', () => {
  it('gives the commands of the cli section sorted by name', () => {
    const section = { commands: { 'acme svc': { app: 'reports', command: 'acme-svc' }, admin: { app: 'admin', command: 'acme-admin serve', summary: 'the admin app' } } };
    expect(parseCliSection(section)).toEqual([
      { name: 'acme svc', app: 'reports', command: 'acme-svc' },
      { name: 'admin', app: 'admin', command: 'acme-admin serve', summary: 'the admin app' },
    ]);
  });

  it('keeps the words of a command list, the folder and the key set', () => {
    const section = { commands: { report: { app: 'reports', command: ['acme-report', '--title', 'Q3 sales'], cwd: 'root', keys: 'operator' } } };
    expect(parseCliSection(section)).toEqual([{ name: 'report', app: 'reports', command: ['acme-report', '--title', 'Q3 sales'], cwd: 'root', keys: 'operator' }]);
  });

  it('refuses an empty command list and an unknown folder', () => {
    expect(() => parseCliSection({ commands: { acme: { app: 'a', command: [] } } })).toThrow(/cli\.commands\.acme\.command/);
    expect(() => parseCliSection({ commands: { acme: { app: 'a', command: 'x', cwd: 'home' } } })).toThrow(/cli\.commands\.acme\.cwd/);
  });

  it('gives no commands for a config without the section', () => {
    expect(parseCliSection(undefined)).toEqual([]);
  });

  it('refuses a name with upper case or two spaces', () => {
    expect(() => parseCliSection({ commands: { 'Acme  svc': { app: 'a', command: 'x' } } })).toThrow('cli.commands "Acme  svc" must be lower case words separated by one space');
  });

  it('refuses an entry without a command', () => {
    expect(() => parseCliSection({ commands: { acme: { app: 'a' } } })).toThrow(/cli\.commands\.acme\.command/);
  });

  it('refuses two names where one starts the other', () => {
    expect(() => parseCliSection({ commands: { acme: { app: 'a', command: 'x' }, 'acme svc': { app: 'a', command: 'y' } } })).toThrow('cli.commands "acme" and "acme svc" overlap');
  });
});
