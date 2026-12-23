/** @jsxImportSource react */
// The integration wizard in jsdom: the four steps of a new postbacks integration with its request
// preview and its secret shown once, the pixel step of a Meta integration with the vendor events of
// the server and where each row is sent, a member who reads no events, and the test send from the
// wizard and from the row menu.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { POSTBACK_FIELD_DOCS } from '../../../../src/services/postback-fields.mts';
import { type Answers, mountPartner } from '../../../support/console.tsx';
import { INTEGRATIONS, makeIntegration, META_EVENTS, META_ID, POSTBACK_ID, POSTBACKS_ID, TAGS } from '../../../support/console/integration-pages.mts';
import { ALL_LEAVES, makeLink } from '../../../support/console/partner-pages.mts';

afterEach(() => cleanup());

const NEW_ID = '0190f0f0-0000-7000-8000-00000000d009';
const PREVIEW_URL = 'https://t.milareads.net/pb?cid=fb.1.17024&click_id=fb.1.17024';
const ANSWERS: Answers = {
  'GET /integrations': INTEGRATIONS,
  'GET /tags': TAGS,
  'GET /links': { rows: [makeLink()], live: 1, max: 100, missingParams: 0, currency: 'USD' },
  'POST /integrations/postbacks/preview': { rows: [{ event: 'user.registered', request: { method: 'GET', url: PREVIEW_URL, body: null } }] },
  'POST /integrations': { integration: makeIntegration({ id: NEW_ID, name: 'Spring tracker', postbacks: [] }), secret: 'lwpb_firstSecret' },
  [`POST /integrations/${NEW_ID}/postbacks`]: {},
  [`PATCH /integrations/${META_ID}`]: {},
  [`POST /integrations/${POSTBACKS_ID}/test`]: { deliveryId: 'd-1', outcome: 'delivered', status: 200, error: null },
};

async function openRow(name: string, action: string): Promise<HTMLElement> {
  const grid = await screen.findByRole('table', { name: 'Integrations' });
  const row = (await within(grid).findByText(name)).closest('tr') as HTMLElement;
  fireEvent.click(within(row).getByRole('button', { name: 'Row actions' }));
  fireEvent.click(screen.getByRole('menuitem', { name: action }));
  return screen.findByRole('dialog', { name });
}

describe('IntegrationWizard', () => {
  it('creates a postbacks integration through the four steps and shows its secret once', async () => {
    const calls = mountPartner('/integrations', ALL_LEAVES, ANSWERS);
    fireEvent.click(await screen.findByRole('button', { name: 'Create integration' }));
    const sheet = await screen.findByRole('dialog', { name: 'New integration' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Next' }));
    fireEvent.change(within(sheet).getByLabelText('Name'), { target: { value: 'Spring tracker' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Next' }));
    fireEvent.click(await within(sheet).findByLabelText('Goal 1: 3 episodes'));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Next' }));
    fireEvent.change(within(sheet).getByLabelText('Address'), { target: { value: 'https://t.milareads.net/pb?cid={click_id}' } });
    expect((await within(sheet).findByTestId('preview-url')).textContent).toBe(PREVIEW_URL);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Create' }));
    const secret = await screen.findByRole('dialog', { name: 'Signing secret' });
    expect(within(secret).getByTestId('secret-value').textContent).toBe('lwpb_firstSecret');
    expect(calls.find((c) => c.method === 'POST' && c.path === '/integrations')?.body).toMatchObject({
      type: 'postbacks',
      name: 'Spring tracker',
      allLinks: true,
      linkIds: [],
      goals: [1],
      postbacks: [{ method: 'GET', url: 'https://t.milareads.net/pb?cid={click_id}', allEvents: true }],
    });
    expect(calls.filter((c) => c.method === 'POST' && c.path.startsWith('/integrations') && !c.path.endsWith('/preview'))).toHaveLength(1);
  });

  it('starts a new postback of a member without payments.read with chosen events, not all of them', async () => {
    mountPartner('/integrations', ['integrations.read', 'integrations.write'], ANSWERS);
    fireEvent.click(await screen.findByRole('button', { name: 'Create integration' }));
    const sheet = await screen.findByRole('dialog', { name: 'New integration' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Next' }));
    fireEvent.change(within(sheet).getByLabelText('Name'), { target: { value: 'Spring tracker' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Next' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Next' }));
    expect(within(sheet).getByLabelText('Address')).toBeTruthy();
    expect(within(sheet).queryByRole('button', { name: 'All events' })).toBeNull();
  });

  it('says what the chosen field of a parameter holds', async () => {
    mountPartner('/integrations', ALL_LEAVES, ANSWERS);
    const sheet = await openRow('Mila tracker', 'Edit');
    fireEvent.change(await within(sheet).findByLabelText('Value of click_id'), { target: { value: 'field:amount' } });
    expect(within(sheet).getByText(POSTBACK_FIELD_DOCS.amount.meaning)).toBeTruthy();
  });

  it('asks the preview for the first event that the draft sends', async () => {
    const calls = mountPartner('/integrations', ALL_LEAVES, ANSWERS);
    const sheet = await openRow('Mila tracker', 'Edit');
    await within(sheet).findByTestId('preview-url');
    expect(calls.find((c) => c.path === '/integrations/postbacks/preview')?.body).toMatchObject({ method: 'GET', url: 'https://t.milareads.net/pb', kinds: ['user.registered'] });
  });

  it('saves the event map of a Meta integration and keeps its token unsent', async () => {
    const calls = mountPartner('/integrations', ALL_LEAVES, ANSWERS);
    const sheet = await openRow('Meta winter ads', 'Edit');
    expect(within(sheet).getAllByRole('alert').some((a) => (a.textContent ?? '').includes('A test event code is set'))).toBe(true);
    expect((within(sheet).getByRole('switch', { name: 'Send Payment' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(sheet).getByRole('switch', { name: 'Send Registered' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH' && c.path === `/integrations/${META_ID}`)).toBe(true));
    const body = calls.find((c) => c.method === 'PATCH')?.body as { settings: { pixelId: string; events: unknown[] }; credential?: string };
    expect(body.settings.pixelId).toBe('1184620937451206');
    expect(body.settings.events).toContainEqual({ key: 'user.registered', on: false, fbEvent: 'CompleteRegistration' });
    expect('credential' in body).toBe(false);
  });

  it('offers the vendor events of the server and saves where a row is sent', async () => {
    const calls = mountPartner('/integrations', ALL_LEAVES, ANSWERS);
    const sheet = await openRow('Meta winter ads', 'Edit');
    const event = within(sheet).getByLabelText('Meta event of Registered');
    expect(within(event).getAllByRole('option').map((o) => o.textContent)).toEqual(META_EVENTS);
    fireEvent.change(within(sheet).getByLabelText('Where Registered is sent'), { target: { value: 'both' } });
    expect(within(sheet).getByText(/browser pixel snippet/)).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH' && c.path === `/integrations/${META_ID}`)).toBe(true));
    const body = calls.find((c) => c.method === 'PATCH')?.body as { settings: { events: unknown[] } };
    expect(body.settings.events).toContainEqual({ key: 'user.registered', on: true, fbEvent: 'CompleteRegistration', where: 'both' });
  });

  it('gives a member with integrations.write and no events.read the kinds and goals of the steps', async () => {
    mountPartner('/integrations', ['integrations.read', 'integrations.write'], ANSWERS);
    fireEvent.click(await screen.findByRole('button', { name: 'Create integration' }));
    const sheet = await screen.findByRole('dialog', { name: 'New integration' });
    fireEvent.click(within(sheet).getByRole('radio', { name: /Meta Pixel/ }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Next' }));
    fireEvent.change(within(sheet).getByLabelText('Name'), { target: { value: 'Spring pixel' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Next' }));
    fireEvent.click(await within(sheet).findByLabelText('Goal 2: Paid'));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Next' }));
    const map = within(sheet).getByRole('table', { name: 'Events' });
    expect(within(map).getByText('Registered')).toBeTruthy();
    expect(within(map).getByText('Goal 2: Paid')).toBeTruthy();
  });

  it('sends one test event through a saved postback', async () => {
    const calls = mountPartner('/integrations', ALL_LEAVES, ANSWERS);
    const sheet = await openRow('Mila tracker', 'Edit');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Send test event' }));
    expect((await within(sheet).findByRole('status')).textContent).toBe('Delivered, 200');
    expect(calls.find((c) => c.path === `/integrations/${POSTBACKS_ID}/test`)?.body).toEqual({ kind: 'user.registered', postbackId: POSTBACK_ID });
  });

  it('names the postback of a test send from the row menu', async () => {
    const calls = mountPartner('/integrations', ALL_LEAVES, ANSWERS);
    const grid = await screen.findByRole('table', { name: 'Integrations' });
    fireEvent.click(within((await within(grid).findByText('Mila tracker')).closest('tr') as HTMLElement).getByRole('button', { name: 'Row actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Send test event' }));
    const dialog = await screen.findByRole('dialog', { name: 'Test Mila tracker' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send test event' }));
    expect((await within(dialog).findByRole('status')).textContent).toBe('Delivered, 200');
    expect(calls.find((c) => c.path === `/integrations/${POSTBACKS_ID}/test`)?.body).toEqual({ kind: 'user.registered', postbackId: POSTBACK_ID });
  });
});
