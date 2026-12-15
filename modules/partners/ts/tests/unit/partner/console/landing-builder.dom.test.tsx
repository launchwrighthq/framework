/** @jsxImportSource react */
// The landing builder of the partner console in jsdom: the target step that starts a generation,
// the moments with their roles and nudges, a run with feedback, the spent runs, the hooks and the
// translation of the words, the variants, the checks of the publish, and the page preview.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { BuildView } from '../../../../src/partner/console/landing-data.tsx';
import { type Answers, mountPartner } from '../../../support/console.tsx';
import { BUILDER_ON, makeBuild, makeCard, WORDS } from '../../../support/console/landing-pages.mts';
import { ALL_LEAVES, LINK_OPTIONS } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const CARD = makeCard({ id: '0190f0f0-0000-7000-8000-0000000aa002', subject: { kind: 'podcast', key: 'cold-case', title: 'Cold Case Diaries', art: null }, pill: 'draft', generation: 1, liveGeneration: null, variants: [], usedBy: [] });
const ME = { features: ['landing-builder'] };

function answers(build: BuildView): Answers {
  const path = `/landings/builds/${build.id}`;
  return {
    'GET /landings': { rows: [CARD], max: 500, canBuild: true },
    'GET /landings/builder': BUILDER_ON,
    [`GET /landings/${CARD.id}`]: { ...CARD, previews: [] },
    'GET /landings/builds': { rows: [{ id: build.id, landingId: CARD.id, generation: 1, subject: CARD.subject, template: 'generic', step: build.step, state: 'draft', createdAt: build.createdAt }] },
    [`GET /landings/${CARD.id}/generations`]: { rows: [{ generation: 1, state: 'draft', buildId: build.id, step: build.step, createdAt: build.createdAt }] },
    'POST /landings/builds': build,
    [`GET ${path}`]: build,
    [`PATCH ${path}`]: build,
    [`POST ${path}/runs`]: { id: 'run-1', kind: 'moments', status: 'queued' },
    [`POST ${path}/publish`]: { landingId: CARD.id, generation: 1, state: 'review', requestId: 'req-1' },
    'GET /links/options': LINK_OPTIONS,
    'GET /links/targets': { rows: [{ key: 'cold-case', title: 'Cold Case Diaries', art: null }] },
  };
}

/** Opens the build from the sheet of its landing, as Continue does. */
async function openBuild(build: BuildView) {
  const calls = mountPartner('/links/landings', ALL_LEAVES, answers(build), ME);
  fireEvent.click(await screen.findByRole('button', { name: 'Open Cold Case Diaries' }));
  const sheet = await screen.findByRole('dialog', { name: 'Cold Case Diaries' });
  fireEvent.click(await within(sheet).findByRole('button', { name: 'Continue' }));
  await screen.findByRole('list', { name: 'Builder steps' });
  return calls;
}

const call = (calls: ReturnType<typeof mountPartner>, method: string, path: string) => calls.find((c) => c.method === method && c.path === path);

describe('LandingBuilder', () => {
  it('starts a generation from the item and the template of the target step', async () => {
    const build = makeBuild();
    const calls = mountPartner('/links/landings', ALL_LEAVES, answers(build), ME);
    fireEvent.click(await screen.findByRole('button', { name: 'New landing' }));
    fireEvent.click(await screen.findByRole('radio', { name: 'Cold Case Diaries' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(call(calls, 'POST', '/landings/builds')?.body).toEqual({ subject: { kind: 'podcast', key: 'cold-case' }, template: 'generic' }));
    expect(await screen.findByRole('table', { name: 'Moments' })).toBeTruthy();
  });

  it('gives a kept moment the role of a beat and moves it by a second', async () => {
    const build = makeBuild();
    const calls = await openBuild(build);
    fireEvent.change(await screen.findByLabelText('Role of Part 3, 22:31'), { target: { value: '1' } });
    await waitFor(() => expect((call(calls, 'PATCH', `/landings/builds/${build.id}`)?.body as { selection: { beats: Record<string, number> } }).selection.beats).toEqual({ m4: 1 }));
    fireEvent.click(screen.getByRole('button', { name: 'Later Part 1, 03:12' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'PATCH').some((c) => (c.body as { selection: { nudges: Record<string, number> } }).selection.nudges.m1 === 1)).toBe(true));
  });

  it('starts a moments run with the feedback and an idempotency key', async () => {
    const build = makeBuild();
    const calls = await openBuild(build);
    fireEvent.change(await screen.findByLabelText('What to change'), { target: { value: 'Find a hero in a later part' } });
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
    await waitFor(() => expect(call(calls, 'POST', `/landings/builds/${build.id}/runs`)?.body).toMatchObject({ kind: 'moments', feedback: 'Find a hero in a later part' }));
    const key = (call(calls, 'POST', `/landings/builds/${build.id}/runs`)?.body as { key: string }).key;
    expect(key.length).toBeGreaterThanOrEqual(8);
  });

  it('turns every model control off when the generation has used its runs', async () => {
    await openBuild(makeBuild({ runsUsed: 6 }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('This generation has used all its runs.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Regenerate' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('picks a hook and translates the missing languages on the words step', async () => {
    const build = makeBuild({ step: 'words', words: WORDS });
    const calls = await openBuild(build);
    fireEvent.click(await screen.findByRole('radio', { name: 'A missing tape. A town that forgot.' }));
    await waitFor(() => expect(call(calls, 'PATCH', `/landings/builds/${build.id}`)?.body).toEqual({ hooks: { a: 1 } }));
    fireEvent.click(screen.getByRole('button', { name: 'Translate' }));
    await waitFor(() => expect(call(calls, 'POST', `/landings/builds/${build.id}/runs`)?.body).toMatchObject({ kind: 'translate', face: 'a', locales: ['de'] }));
  });

  it('shows the still of a cut moment from the file route of the build', async () => {
    const file = '0190f0f0-0000-7000-8000-0000000cc001';
    const build = makeBuild({ step: 'cuts', files: [{ id: file, moment: 'm2', role: 'still', locale: '', key: 'landings/cold-case/m2.jpg', contentType: 'image/jpeg' }] });
    await openBuild(build);
    const still = (await screen.findByRole('img', { name: 'Still of Part 1, 18:30' })) as HTMLImageElement;
    expect(still.getAttribute('src')).toMatch(new RegExp(`/landings/builds/${build.id}/files/${file}$`));
  });

  it('draws the page preview from the words of the build', async () => {
    await openBuild(makeBuild({ step: 'words', words: WORDS }));
    const preview = await screen.findByRole('complementary', { name: 'Page preview' });
    expect(within(preview).getByRole('heading', { level: 1 }).textContent).toBe('One receipt.Thirty years of silence.');
    expect(within(preview).getByText('The receipt')).toBeTruthy();
  });

  it('adds a second variant on the variants step', async () => {
    const build = makeBuild({ step: 'variants', words: WORDS, variants: [{ id: 'a', media: 'clip' }] });
    const calls = await openBuild(build);
    fireEvent.click(await screen.findByRole('button', { name: 'Add variant' }));
    await waitFor(() =>
      expect(call(calls, 'PATCH', `/landings/builds/${build.id}`)?.body).toEqual({
        variants: [
          { id: 'a', media: 'clip' },
          { id: 'b', media: 'still' },
        ],
      }),
    );
  });

  it('keeps Publish off while a check fails and lists the gap', async () => {
    await openBuild(makeBuild({ step: 'publish' }));
    const checks = await screen.findByRole('list', { name: 'Checks' });
    expect(within(checks).getByText('variant a, en: the words are missing')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Publish' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('publishes a public landing as a request once every check passes', async () => {
    const build = makeBuild({ step: 'publish', gaps: [], words: WORDS });
    const calls = await openBuild(build);
    fireEvent.click(await screen.findByRole('radio', { name: /^Public/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(call(calls, 'POST', `/landings/builds/${build.id}/publish`)?.body).toEqual({ visibility: 'public' }));
  });
});
