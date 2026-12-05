// jsdom: the persona boot script removes ?qa= from the address in place.
import { afterEach, describe, expect, it } from 'vitest';
import { QA_DEV_MARKER, qaBootScript } from '../../../src/index.mts';

type Diag = { marker: string; persona: string; stripped: boolean; error?: string };
const diag = (): Diag | undefined => (window as unknown as { __lwQaPersona?: Diag }).__lwQaPersona;

afterEach(() => {
  window.history.replaceState(null, '', '/');
  delete (window as unknown as { __lwQaPersona?: Diag }).__lwQaPersona;
});

describe('qaBootScript', () => {
  it('removes ?qa= with replaceState and keeps the other parameters and the hash', () => {
    window.history.replaceState({ kept: true }, '', '/catalog?page=2&qa=member#tgWebAppData=x');
    const length = window.history.length;
    new Function(qaBootScript('member'))();
    expect(window.location.pathname).toBe('/catalog');
    expect(window.location.search).toBe('?page=2');
    expect(window.location.hash).toBe('#tgWebAppData=x');
    expect(window.history.length).toBe(length);
    expect(window.history.state).toEqual({ kept: true });
    expect(diag()).toEqual({ marker: QA_DEV_MARKER, persona: 'member', stripped: true });
  });

  it('leaves an address without ?qa= as it is', () => {
    window.history.replaceState(null, '', '/catalog?page=2');
    new Function(qaBootScript('member'))();
    expect(window.location.search).toBe('?page=2');
    expect(diag()?.stripped).toBe(false);
  });
});
