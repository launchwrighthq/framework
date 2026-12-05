import { describe, expect, it } from 'vitest';
import { serverFacts } from '../../../src/services/server-facts.mts';

const NOW = Date.parse('2026-12-02T10:00:00Z');

function request(headers: Record<string, string>): Request {
  return new Request('https://x.test/', { headers });
}

describe('serverFacts', () => {
  it('reads the zone, the viewport and the theme from the fact cookies', () => {
    expect(serverFacts(request({ cookie: 'lw_tz=Europe%2FBerlin; lw_vp=tablet; lw_theme=dark', 'sec-ch-ua-mobile': '?1' }), NOW)).toEqual({
      now: NOW,
      timeZone: 'Europe/Berlin',
      viewport: 'tablet',
      theme: 'dark',
    });
  });

  it('takes phone from the mobile client hint without a viewport cookie', () => {
    expect(serverFacts(request({ 'sec-ch-ua-mobile': '?1' }), NOW).viewport).toBe('phone');
  });

  it('falls back to UTC, desktop and no theme on a first visit', () => {
    expect(serverFacts(request({}), NOW)).toEqual({ now: NOW, timeZone: 'UTC', viewport: 'desktop' });
  });

  it('replaces an unknown zone with UTC', () => {
    expect(serverFacts(request({ cookie: 'lw_tz=Mars%2FOlympus' }), NOW).timeZone).toBe('UTC');
  });

  it('leaves the theme out of a Mini App document', () => {
    expect(serverFacts(request({ cookie: 'lw_theme=dark' }), NOW, { mini: true }).theme).toBeUndefined();
  });
});
