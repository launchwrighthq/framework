import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LabApp } from '../../../../../src/app/services/shell/LabApp.tsx';
import { button, click, field, mount, text, typeInto, unmountAll } from '../../../../support/app-dom.tsx';
import { fakeLabApi, makeDetail, makeSummary } from '../../../../support/lab-api.mts';

const ask = { kind: 'choice' as const, question: 'Which variant would you ship?' };
const list = [
  makeSummary({ slug: 'pricing', ask, answers: 3 }),
  makeSummary({ slug: 'feed', title: 'Feed ranking', type: 'data', status: 'picked', picked: ['a'], spentUsd: 0.42 }),
  makeSummary({ slug: 'story', title: 'Story editor', custom: { page: 'index.html', reason: 'adopted' } }),
  makeSummary({ slug: 'promo-cards', title: '', type: null, status: null, fault: 'meta.json: status is not open, picked, shipped or dropped' }),
];
const answers = { kind: 'choice' as const, blind: false, complete: false, mine: [], results: { perVariant: { current: { count: 1 }, a: { count: 2 } }, people: 3 }, reopened: [] };

function api() {
  return fakeLabApi({ experiments: list, details: { pricing: makeDetail({ ask }), feed: makeDetail(list[1]) }, answers });
}

beforeEach(() => {
  window.history.replaceState(null, '', '/lab/');
});

afterEach(() => {
  unmountAll();
  window.localStorage.clear();
});

describe('LabApp home', () => {
  it('lists each experiment with its type, status, pick and badges', async () => {
    const host = await mount(<LabApp api={api()} />);
    const rows = [...host.querySelectorAll('main tbody tr')].map(text);
    expect(rows[0]).toContain('Pricing plans');
    expect(rows.find((r) => r.includes('Feed ranking'))).toContain('a: Cards');
    expect(rows.find((r) => r.includes('Feed ranking'))).toContain('$0.42');
    expect(rows.find((r) => r.includes('Story editor'))).toContain('custom');
  });

  it('shows a broken experiment as a red row that names the fault', async () => {
    const host = await mount(<LabApp api={api()} />);
    const fault = host.querySelector('main tr.lab-row-fault');
    expect(fault && text(fault)).toContain('promo-cards');
    expect(fault && text(fault)).toContain('meta.json: status is not open, picked, shipped or dropped');
  });

  it('groups the sidebar by type and hides closed experiments under Open', async () => {
    const host = await mount(<LabApp api={api()} />);
    const nav = host.querySelector('nav[aria-label="Experiments"]')!;
    expect([...nav.querySelectorAll('h2')].map(text)).toEqual(['Kit', 'UI', 'Data', 'Other']);
    await click(button(nav, 'Open'));
    expect(text(nav)).not.toContain('feed');
    expect(text(nav)).toContain('pricing');
  });
});

describe('LabApp experiment', () => {
  it('draws the kit block in a region named for the slug while the experiment reads', async () => {
    window.history.replaceState(null, '', '/lab/pricing/');
    const host = await mount(<LabApp api={{ ...api(), experiment: () => new Promise<never>(() => undefined) }} />);
    const region = host.querySelector('main section[aria-label="Reading pricing"]');
    expect(region?.querySelector('.lw-block-skeleton[aria-busy="true"]')).not.toBeNull();
    expect(host.querySelector('header.lab-header')).toBeNull();
  });

  it('opens an experiment from the sidebar with the header and its buttons', async () => {
    const host = await mount(<LabApp api={api()} />);
    await click(host.querySelector('nav a[href="/lab/pricing/"]')!);
    expect(window.location.pathname).toBe('/lab/pricing/');
    const header = host.querySelector('header.lab-header')!;
    expect(text(header)).toContain('Which plan layout sells the monthly plan?');
    expect(button(header, 'Pick')).toBeTruthy();
    expect(button(header, 'Drop')).toBeTruthy();
  });

  it('leaves out the answer panel when meta.json has no ask', async () => {
    window.history.replaceState(null, '', '/lab/feed/');
    const host = await mount(<LabApp api={api()} />);
    expect(host.querySelector('header.lab-header')).not.toBeNull();
    expect(host.querySelector('aside[aria-label="Answer"]')).toBeNull();
  });

  it('asks for a name, then posts the choice about the main item', async () => {
    window.history.replaceState(null, '', '/lab/pricing/');
    const fake = api();
    const host = await mount(<LabApp api={fake} />);
    const panel = host.querySelector('aside[aria-label="Answer"]')!;
    await typeInto(field(panel, 'Your name'), 'ops');
    await click(button(panel, 'Save'));
    expect(text(panel)).toContain('You: ops');
    expect(text(panel)).toContain('2 chose it');
    await click(panel.querySelector('input[type="radio"][value="a"]')!);
    await click(button(panel, 'Send'));
    expect(fake.calls.filter((c) => c.method === 'answer').map((c) => c.args)).toEqual([['pricing', { item: 'main', kind: 'choice', value: 'a', person: 'ops' }]]);
    expect(window.localStorage.getItem('lab.person')).toBe('ops');
  });

  it('shows the reopened notice in the answer panel for the main item', async () => {
    window.history.replaceState(null, '', '/lab/pricing/');
    window.localStorage.setItem('lab.person', 'ops');
    const fake = fakeLabApi({ details: { pricing: makeDetail({ ask }) }, answers: { ...answers, reopened: ['main'] } });
    const host = await mount(<LabApp api={fake} />);
    expect(text(host.querySelector('aside[aria-label="Answer"]')!)).toContain('Your answer was opened again: a file changed.');
  });

  it('names lw lab ship in the header of a picked experiment and keeps Drop', async () => {
    window.history.replaceState(null, '', '/lab/feed/');
    const header = (await mount(<LabApp api={api()} />)).querySelector('header.lab-header')!;
    expect(text(header)).toContain('Ship with lw lab ship feed --ref <commit>');
    expect(button(header, 'Drop')).toBeTruthy();
    expect([...header.querySelectorAll('button')].map(text)).not.toContain('Pick');
  });

  it('picks variants in the Pick dialog that shows the answers next to each', async () => {
    window.history.replaceState(null, '', '/lab/pricing/');
    window.localStorage.setItem('lab.person', 'ops');
    const fake = api();
    const host = await mount(<LabApp api={fake} />);
    await click(button(host.querySelector('header.lab-header')!, 'Pick'));
    const dialog = host.querySelector('[role="dialog"]')!;
    expect(text(dialog)).toContain('a: Cards');
    expect(text(dialog)).toContain('2 chose it');
    await click(dialog.querySelector('input[type="checkbox"]:not(:checked)')!);
    await typeInto(field(dialog, 'Note (optional)'), 'layout of current');
    await click(button(dialog, 'Pick'));
    expect(fake.calls.filter((c) => c.method === 'pick').map((c) => c.args)).toEqual([['pricing', ['current'], 'layout of current']]);
  });

  it('drops the experiment with the reason of the Drop dialog', async () => {
    window.history.replaceState(null, '', '/lab/pricing/');
    const fake = api();
    const host = await mount(<LabApp api={fake} />);
    await click(button(host.querySelector('header.lab-header')!, 'Drop'));
    const dialog = host.querySelector('[role="dialog"]')!;
    await typeInto(field(dialog, 'Why the experiment stops'), 'no buyer');
    await click(button(dialog, 'Drop'));
    expect(fake.calls.filter((c) => c.method === 'drop').map((c) => c.args)).toEqual([['pricing', 'no buyer']]);
  });
});
