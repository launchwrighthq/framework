// The router DSL: path matching, the link and buttons builders, and redirect.
import { describe, expect, it } from 'vitest';
import { act, buttons, findRoute, isRedirect, link, matchRoute, NAV_GO, redirect, route, slug } from '../../../../src/engine/services/screen.mts';

const table = [
  route('home', { view: () => ({ text: 'Home' }) }),
  route('bots', { view: () => ({ text: 'Bots' }) }),
  route('bots/:id', { view: () => ({ text: 'Bot' }) }),
  route('bots/:id/rotate', { view: () => ({ text: 'Rotate' }) }),
  route('*', { view: () => ({ text: 'Unknown' }) }),
];

describe('route and matchRoute', () => {
  it('matches a static path and a param path', () => {
    expect(matchRoute(table, 'home')?.route.path).toBe('home');
    const m = matchRoute(table, 'bots/12345');
    expect(m?.route.path).toBe('bots/:id');
    expect(m?.params).toEqual({ id: '12345' });
  });

  it('captures a deeper param path', () => {
    expect(matchRoute(table, 'bots/7/rotate')?.params).toEqual({ id: '7' });
  });

  it('falls back to the * route with the path in params', () => {
    const m = matchRoute(table, 'nope/here');
    expect(m?.route.path).toBe('*');
    expect(m?.params).toEqual({ path: 'nope/here' });
  });

  it('ignores the fallback route in findRoute', () => {
    expect(findRoute(table, 'nope/here')).toBeUndefined();
    expect(findRoute(table, 'bots/9')?.params).toEqual({ id: '9' });
  });

  it('refuses a path outside the grammar', () => {
    expect(() => route('Bad Path', { view: () => ({ text: '' }) })).toThrow(/Route path/);
  });
});

describe('link, act and buttons', () => {
  it('targets a route through the nav:go action', () => {
    expect(link('My bots', 'bots')).toEqual({ text: 'My bots', action: NAV_GO, args: ['bots'] });
    expect(act).toBe(link);
  });

  it('refuses a link to a pattern', () => {
    expect(() => link('Open', 'bots/:id')).toThrow(/pattern/);
  });

  it('builds a one-per-row grid from labels, each a link to its slug', () => {
    const { rows } = buttons(['Rotate', 'Disable token', 'Delete']);
    expect(rows).toEqual([
      [{ text: 'Rotate', action: NAV_GO, args: ['rotate'] }],
      [{ text: 'Disable token', action: NAV_GO, args: ['disable_token'] }],
      [{ text: 'Delete', action: NAV_GO, args: ['delete'] }],
    ]);
  });

  it('passes a ButtonSpec through buttons', () => {
    const { rows } = buttons([link('Open', 'bots/1'), { text: 'Site', url: 'https://x.test' }]);
    expect(rows[0]).toEqual([{ text: 'Open', action: NAV_GO, args: ['bots/1'] }]);
    expect(rows[1]).toEqual([{ text: 'Site', url: 'https://x.test' }]);
  });

  it('slugs a label to a path segment', () => {
    expect(slug('Rotate Token')).toBe('rotate_token');
    expect(slug('@news_bot!')).toBe('news_bot');
  });
});

describe('redirect', () => {
  it('builds and reads a redirect', () => {
    expect(isRedirect(redirect('home'))).toBe(true);
    expect(isRedirect({ text: 'x' })).toBe(false);
  });
});
