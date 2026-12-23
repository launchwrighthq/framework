/** @jsxImportSource react */
// The React view of the generic template in jsdom: the blocks of the page JSON, the doors and the
// funnel steps that they send, the gate, the offer sheet and its claim, a product block, and the
// clock of a held offer.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { LandingHold, LandingPageAnswer, LandingStepKind } from '../../../../src/client/services/landing-page.mts';
import { LandingView, timeLeft } from '../../../../src/client/services/landing-view.tsx';

afterEach(() => cleanup());

function makePage(overrides: Partial<LandingPageAnswer> = {}): LandingPageAnswer {
  return {
    slug: 'mf8k2q0a',
    landingId: '0190f0f0-0000-7000-8000-0000000aa001',
    variant: 'a',
    template: 'generic',
    locale: 'en',
    gate: null,
    subject: { kind: 'podcast', key: 'midnight-files', title: 'Midnight Files' },
    blocks: [
      { kind: 'hero', title: 'Midnight Files', hook: ['A missing tape.', 'A town that forgot.'], description: 'True crime, 42 episodes', image: 'https://cdn.example/hero.jpg', clip: null },
      { kind: 'offer' },
      { kind: 'proof', items: [{ title: 'The receipt', line: 'Dated the day after she left.', image: null, clip: null }], facts: { plays: '1.4M', episodes: '42' } },
      { kind: 'faq', items: [{ q: 'Is it really free?', a: 'Episode 1 plays right away.' }] },
      { kind: 'closing', title: 'Episode 1 is waiting', line: 'Press play.', image: null },
    ],
    door: 'telegram',
    opensIn: 'same',
    cta: 'https://t.me/podcasts_bot/app?startapp=l_mf8k2q0a',
    secondary: { door: 'web', url: 'https://go.milareads.com/?ref=p_abc' },
    forward: ['click_id'],
    offer: { kind: 'free_month', label: '1 month free for new listeners', fields: {}, delayS: 600, hours: 24, hold: null },
    capture: null,
    preview: false,
    ...overrides,
  };
}

const HOLD: LandingHold = { id: 'hold-1', endsAt: '2026-12-15T00:00:00.000Z', claimed: true, door: '0190f0f0-0000-7000-8000-0000000bb001' };
const NOW = (): number => Date.parse('2026-12-14T00:00:00.000Z');

describe('LandingView', () => {
  it('draws the hero, the offer, the proof, the questions and the closing of the page', () => {
    render(<LandingView page={makePage()} onOpen={() => undefined} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('A missing tape.A town that forgot.');
    expect(screen.getByRole('img', { name: 'Midnight Files' }).getAttribute('src')).toBe('https://cdn.example/hero.jpg');
    expect(within(screen.getByRole('region', { name: '1 month free for new listeners' })).getByRole('button', { name: 'Claim' })).toBeTruthy();
    const proof = screen.getByRole('region', { name: 'Why people stay' });
    expect(within(proof).getByText('1.4M')).toBeTruthy();
    expect(within(proof).getByRole('heading', { name: 'The receipt' })).toBeTruthy();
    expect(screen.getByText('Is it really free?')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Episode 1 is waiting' })).toBeTruthy();
  });

  it('opens the door of each button with its address and sends each step once', () => {
    const opened: Array<[string, string | null, string]> = [];
    const steps: LandingStepKind[] = [];
    render(<LandingView page={makePage()} onOpen={(door, url, button) => opened.push([door, url, button])} onStep={(k) => steps.push(k)} />);
    const hero = screen.getByRole('region', { name: 'Midnight Files' });
    fireEvent.click(within(hero).getByRole('button', { name: 'Open in Telegram' }));
    fireEvent.click(within(hero).getByRole('button', { name: 'Open on the web' }));
    expect(opened).toEqual([
      ['telegram', 'https://t.me/podcasts_bot/app?startapp=l_mf8k2q0a', 'primary'],
      ['web', 'https://go.milareads.com/?ref=p_abc', 'secondary'],
    ]);
    expect(steps).toEqual(['view', 'cta', 'tg']);
  });

  it('shows the gate first and sends gate_pass before the view', () => {
    const steps: LandingStepKind[] = [];
    render(<LandingView page={makePage({ gate: 'adult' })} onOpen={() => undefined} onStep={(k) => steps.push(k)} />);
    expect(screen.queryByRole('heading', { name: 'Episode 1 is waiting' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'I am old enough' }));
    expect(screen.getByRole('heading', { name: 'Episode 1 is waiting' })).toBeTruthy();
    expect(steps).toEqual(['gate_pass', 'view']);
  });

  it('raises the offer sheet after its delay and claims the offer from it', async () => {
    const steps: LandingStepKind[] = [];
    let claims = 0;
    const page = makePage({ offer: { kind: 'free_month', label: '1 month free for new listeners', fields: {}, delayS: 0, hours: 24, hold: null } });
    render(<LandingView page={page} clock={NOW} onOpen={() => undefined} onStep={(k) => steps.push(k)} onClaim={() => {
          claims += 1;
          return HOLD;
        }} />);
    const sheet = await screen.findByRole('dialog', { name: '1 month free for new listeners' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Claim my offer' }));
    expect(claims).toBe(1);
    expect(steps).toContain('offer_shown');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('Held for 24:00:00')).toBeTruthy();
  });

  it('opens a door with the hold that the visitor claimed on the page', async () => {
    const opened: Array<string | null> = [];
    render(<LandingView page={makePage()} clock={NOW} onOpen={(_door, url) => opened.push(url)} onClaim={() => HOLD} />);
    fireEvent.click(screen.getByRole('button', { name: 'Claim' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Claim' })).toBeNull());
    fireEvent.click(screen.getAllByRole('button', { name: 'Open on the web' })[0] as HTMLElement);
    expect(opened).toEqual([`https://go.milareads.com/?ref=p_abc&hold=${HOLD.door}`]);
  });

  it('raises no offer sheet once the visitor claimed the offer', () => {
    const page = makePage({ offer: { kind: 'free_month', label: '1 month free for new listeners', fields: {}, delayS: 0, hours: 24, hold: HOLD } });
    render(<LandingView page={page} onOpen={() => undefined} />);
    expect(screen.queryByRole('button', { name: 'Claim' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('draws a block of a product template through its view', () => {
    const page = makePage({ blocks: [{ kind: 'ranking', place: 2 }] });
    render(<LandingView page={page} onOpen={() => undefined} blocks={{ ranking: (b) => <p>{`Number ${String(b.place)} this week`}</p> }} />);
    expect(screen.getByText('Number 2 this week')).toBeTruthy();
  });
});

describe('timeLeft', () => {
  it('gives the hours, minutes and seconds until the end', () => {
    expect(timeLeft('2026-12-14T01:00:00.000Z', Date.parse('2026-12-14T00:00:01.000Z'))).toBe('00:59:59');
    expect(timeLeft('2026-12-14T01:00:00.000Z', Date.parse('2026-12-14T02:00:00.000Z'))).toBe('00:00:00');
  });
});
