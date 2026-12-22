// The settings page: a flag shows as a toggle with rollout editing, every change asks for a reason,
// and a family key saves a member key in the picked custom scope.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import Settings, {
  draftSchema,
  familyParts,
  flagDraft,
  flagSummary,
  memberKey,
  pickableScopes,
  type SettingField,
  scopeOptions,
  typedShape,
} from '../../../../src/console/platform/settings.page.tsx';
import { createMemoryHistory } from '../../../../src/react/index.mts';
import type { SettingView } from '../../../../src/services/wire.mts';
import { fakeApi, meOf, WithConsole } from '../../../support/dom.tsx';

afterEach(() => cleanup());

const FLAG: SettingView = {
  key: 'feed.beta',
  module: 'feed',
  type: 'flag',
  nullable: false,
  schema: {},
  default: { enabled: false },
  effective: { enabled: true, rollout: { by: 'user', percent: 25 } },
  source: 'global',
  invalid: false,
  description: 'The feed beta',
  scope: 'global',
  secret: false,
  bootOnly: false,
};

function mount(permissions: string[]) {
  const api = fakeApi([
    (c) => (c.method === 'GET' && c.path === '/settings' ? { body: [FLAG] } : undefined),
    (c) => (c.method === 'PUT' && c.path === '/settings/feed.beta' ? { body: { key: 'feed.beta' } } : undefined),
    (c) => (c.method === 'POST' && c.path === '/settings/feed.beta/reset' ? { body: { key: 'feed.beta', removed: true } } : undefined),
  ]);
  render(
    <WithConsole me={meOf(permissions)} client={api.client} history={createMemoryHistory('/settings')}>
      <Settings />
    </WithConsole>,
  );
  return api;
}

const WRITER = ['console.enter', 'console.settings.read', 'console.settings.write'];

describe('flag drafts', () => {
  it('turns a flag value into a draft and back', () => {
    expect(flagDraft({ enabled: true, rollout: { by: 'tenant', percent: 10 } })).toEqual({ enabled: true, mode: 'tenant', percent: '10', allow: '' });
    expect(flagDraft({ enabled: false, rollout: { allow: ['a', 'b'] } })).toEqual({ enabled: false, mode: 'allow', percent: '', allow: 'a, b' });
    expect(flagDraft(undefined)).toEqual({ enabled: false, mode: 'all', percent: '', allow: '' });
    const schema = draftSchema(FLAG);
    const parse = (value: unknown) => schema.safeParse({ value, reason: 'r', scope: 'global' });
    expect(parse({ enabled: true, mode: 'all', percent: '5', allow: 'x' })).toMatchObject({ success: true, data: { value: { enabled: true } } });
    expect(parse({ enabled: true, mode: 'allow', percent: '', allow: 'u-1, t-2 u-3' })).toMatchObject({
      data: { value: { enabled: true, rollout: { allow: ['u-1', 't-2', 'u-3'] } } },
    });
    expect(parse({ enabled: true, mode: 'user', percent: '12.5', allow: '' })).toMatchObject({ data: { value: { enabled: true, rollout: { by: 'user', percent: 12.5 } } } });
    expect(parse({ enabled: true, mode: 'user', percent: '101', allow: '' }).error?.issues[0]).toMatchObject({ path: ['value', 'percent'] });
    expect(parse({ enabled: true, mode: 'allow', percent: '', allow: ' , ' }).error?.issues[0]).toMatchObject({ path: ['value', 'allow'] });
    expect(flagSummary(FLAG.effective)).toBe('On for 25 % of the users');
    expect(flagSummary({ enabled: false, rollout: { by: 'user', percent: 25 } })).toBe('Off for every user');
  });
});

describe('Settings page with a flag', () => {
  it('shows the flag as a toggle with its rollout, asks for a reason, and saves the flag value', async () => {
    const api = mount(WRITER);
    const card = (await screen.findByText('The feed beta')).closest('section') as HTMLElement;
    expect(within(card).getByText('On for 25 % of the users')).toBeTruthy();
    const toggle = within(card).getByRole('switch', { name: 'On' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect((within(card).getByLabelText('Percent') as HTMLInputElement).value).toBe('25');

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(within(card).getByRole('button', { name: /save/i }));
    expect(await within(card).findByText('Give the reason for the change')).toBeTruthy();
    expect(api.calls.filter((c) => c.method === 'PUT')).toEqual([]);

    fireEvent.click(toggle);
    fireEvent.click(within(card).getByRole('button', { name: 'A share of the tenants' }));
    fireEvent.change(within(card).getByLabelText('Percent'), { target: { value: '150' } });
    fireEvent.change(within(card).getByLabelText('Reason'), { target: { value: 'wider beta' } });
    fireEvent.click(within(card).getByRole('button', { name: /save/i }));
    expect(await within(card).findByText('Give a percent from 0 to 100')).toBeTruthy();

    fireEvent.change(within(card).getByLabelText('Percent'), { target: { value: '40' } });
    fireEvent.click(within(card).getByRole('button', { name: /save/i }));
    await waitFor(() => expect(api.calls.filter((c) => c.method === 'PUT')).toHaveLength(1));
    expect(api.calls.find((c) => c.method === 'PUT')).toMatchObject({
      path: '/settings/feed.beta',
      body: { value: { enabled: true, rollout: { by: 'tenant', percent: 40 } }, reason: 'wider beta', scope: 'global' },
    });

    fireEvent.click(within(card).getByRole('button', { name: 'Listed ids' }));
    fireEvent.change(within(card).getByLabelText('Ids'), { target: { value: 'tenant-a, user-b' } });
    fireEvent.change(within(card).getByLabelText('Reason'), { target: { value: 'pilot only' } });
    fireEvent.click(within(card).getByRole('button', { name: /save/i }));
    await waitFor(() => expect(api.calls.filter((c) => c.method === 'PUT')).toHaveLength(2));
    expect(api.calls.filter((c) => c.method === 'PUT')[1]?.body).toEqual({ value: { enabled: true, rollout: { allow: ['tenant-a', 'user-b'] } }, reason: 'pilot only', scope: 'global' });
  });

  it('asks for a reason before a reset', async () => {
    const api = mount(WRITER);
    const card = (await screen.findByText('The feed beta')).closest('section') as HTMLElement;
    fireEvent.click(within(card).getByRole('button', { name: 'Reset to default' }));
    expect(await within(card).findByText('Give the reason for the reset')).toBeTruthy();
    expect(api.calls.filter((c) => c.method === 'POST')).toEqual([]);
  });

  it('shows the flag read only without the write leaf', async () => {
    mount(['console.enter', 'console.settings.read']);
    const card = (await screen.findByText('The feed beta')).closest('section') as HTMLElement;
    expect((within(card).getByRole('switch', { name: 'On' }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(card).queryByLabelText('Reason')).toBeNull();
  });
});

const SHARE: SettingField = {
  key: 'mail.share.{provider}',
  module: 'mail',
  type: 'number',
  nullable: false,
  schema: { type: 'number' },
  default: 0.5,
  effective: 0.5,
  source: 'default',
  invalid: false,
  description: 'The traffic share of one mail provider',
  scope: 'global',
  scopes: ['team', 'tenant'],
  family: 'mail.share.{provider}',
  secret: false,
  bootOnly: false,
};

describe('scope and family helpers', () => {
  it('lists the custom scopes and the rows that a change can go to', () => {
    expect(pickableScopes([SHARE, { ...SHARE, key: 'mail.region', scopes: ['group', 'team'] }, FLAG])).toEqual(['team', 'group']);
    expect(scopeOptions(SHARE, { scope: 'team', id: 'a1' })).toEqual([
      { value: 'global', label: 'Every tenant' },
      { value: 'tenant', label: 'This tenant' },
      { value: 'team', label: 'This team (a1)' },
    ]);
    expect(scopeOptions(SHARE, { scope: 'group', id: 'g1' }).map((o) => o.value)).toEqual(['global', 'tenant']);
    expect(scopeOptions(FLAG, null)).toEqual([{ value: 'global', label: 'Every tenant' }]);
  });

  it('builds a member key only from lower case parts', () => {
    expect(familyParts('llm.{provider}.limit.{model}')).toEqual(['provider', 'model']);
    expect(memberKey('mail.share.{provider}', { provider: ' resend ' })).toBe('mail.share.resend');
    expect(memberKey('mail.share.{provider}', { provider: 'Re Send' })).toBeUndefined();
    expect(memberKey('mail.share.{provider}', {})).toBeUndefined();
  });
});

describe('Settings page with a key family and a custom scope', () => {
  function mountFamily() {
    const api = fakeApi([
      (c) => (c.method === 'GET' && c.path === '/settings' ? { body: [SHARE] } : undefined),
      (c) => (c.method === 'PUT' && c.path === '/settings/mail.share.resend' ? { body: { key: 'mail.share.resend' } } : undefined),
    ]);
    render(
      <WithConsole me={meOf(WRITER)} client={api.client} history={createMemoryHistory('/settings')}>
        <Settings />
      </WithConsole>,
    );
    return api;
  }

  it('saves the member key of the key parts in the picked custom scope', async () => {
    const api = mountFamily();
    fireEvent.change(await screen.findByLabelText('Scope id'), { target: { value: 'a1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show values' }));
    await waitFor(() => expect(api.calls.some((c) => c.method === 'GET' && c.search.get('scope') === 'team' && c.search.get('id') === 'a1')).toBe(true));
    const card = (await screen.findByText('The traffic share of one mail provider')).closest('section') as HTMLElement;
    fireEvent.change(within(card).getByLabelText('Key part provider'), { target: { value: 'resend' } });
    fireEvent.change(within(card).getByLabelText('Value'), { target: { value: '0.8' } });
    fireEvent.change(within(card).getByLabelText('Reason'), { target: { value: 'pilot' } });
    fireEvent.click(within(card).getByRole('button', { name: 'This team (a1)' }));
    fireEvent.click(within(card).getByRole('button', { name: /save/i }));
    await waitFor(() => expect(api.calls.filter((c) => c.method === 'PUT')).toHaveLength(1));
    expect(api.calls.find((c) => c.method === 'PUT')).toMatchObject({
      path: '/settings/mail.share.resend',
      body: { value: 0.8, reason: 'pilot', scope: 'team', id: 'a1' },
    });
  });

  it('refuses to save a family value without the key parts', async () => {
    const api = mountFamily();
    const card = (await screen.findByText('The traffic share of one mail provider')).closest('section') as HTMLElement;
    fireEvent.change(within(card).getByLabelText('Reason'), { target: { value: 'pilot' } });
    fireEvent.click(within(card).getByRole('button', { name: /save/i }));
    expect(await within(card).findByText('Give each key part in lower case letters, digits, "_" or "-"')).toBeTruthy();
    expect(api.calls.filter((c) => c.method === 'PUT')).toEqual([]);
  });
});

const DAILY: SettingField = {
  ...SHARE,
  key: 'gpu.group.video.daily',
  module: 'gpu',
  type: 'json',
  nullable: true,
  schema: { anyOf: [{ type: 'object' }, { const: 'none' }, { type: 'null' }] },
  default: null,
  effective: null,
  description: 'The daily limit of one group',
  scopes: ['environment'],
  family: 'gpu.group.{group}.daily',
  environment: 'staging',
};

describe('scopeOptions with an environment', () => {
  it('names the environment of the read once and the reach of the global row', () => {
    const own = [
      { value: 'global', label: 'Every environment' },
      { value: 'environment', label: 'This environment (staging)' },
    ];
    expect(scopeOptions(DAILY, null)).toEqual(own);
    expect(scopeOptions(DAILY, { scope: 'environment', id: 'staging' })).toEqual(own);
    expect(scopeOptions({ ...DAILY, scopes: ['environment', 'tenant'] }, null)[0]?.label).toBe('Every tenant and environment');
  });
});

describe('draftSchema of a nullable JSON setting', () => {
  it.each([
    ['{"amount":"20","currency":"USD"}', { amount: '20', currency: 'USD' }],
    ['"none"', 'none'],
    ['null', null],
    ['  ', null],
  ])('turns the text %j into its value', (text, value) => {
    expect(draftSchema(DAILY).safeParse({ value: text, reason: 'r', scope: 'environment' })).toMatchObject({ success: true, data: { value } });
  });

  it('refuses text that is not JSON, and an empty text without null', () => {
    const issue = (field: SettingField, value: string) => draftSchema(field).safeParse({ value, reason: 'r', scope: 'global' }).error?.issues[0]?.message;
    expect(issue(DAILY, 'none')).toMatch(/^This is not JSON/);
    expect(issue({ ...DAILY, nullable: false }, '')).toMatch(/^This is not JSON/);
  });
});

describe('Settings page with an environment key', () => {
  it('saves to the environment of the app, then to the environment of the pick', async () => {
    const api = fakeApi([
      (c) => (c.method === 'GET' && c.path === '/settings' ? { body: [{ ...DAILY, environment: c.search.get('id') ?? 'staging' }] } : undefined),
      (c) => (c.method === 'PUT' && c.path === `/settings/${DAILY.key}` ? { body: { key: DAILY.key } } : undefined),
    ]);
    render(
      <WithConsole me={meOf(WRITER)} client={api.client} history={createMemoryHistory('/settings')}>
        <Settings />
      </WithConsole>,
    );
    const save = async (chip: string, text: string) => {
      fireEvent.click(await screen.findByRole('button', { name: chip }));
      fireEvent.change(screen.getByLabelText('Value (JSON)'), { target: { value: text } });
      fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'pilot' } });
      fireEvent.click(screen.getByRole('button', { name: /save/i }));
    };
    const puts = () => api.calls.filter((c) => c.method === 'PUT').map((c) => c.body);
    await save('This environment (staging)', '"none"');
    await waitFor(() => expect(puts()).toEqual([{ value: 'none', reason: 'pilot', scope: 'environment' }]));
    fireEvent.change(screen.getByLabelText('Scope id'), { target: { value: 'production' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show values' }));
    await save('This environment (production)', '');
    await waitFor(() => expect(puts()[1]).toEqual({ value: null, reason: 'pilot', scope: 'environment', id: 'production' }));
  });
});

const BRAND: SettingField = {
  key: 'brand.theme',
  module: 'brand',
  type: 'object',
  nullable: false,
  schema: { type: 'object', properties: { name: { type: 'string', maxLength: 40 }, dark: { type: 'boolean' }, mode: { type: 'string', enum: ['plain', 'season'] } } },
  default: { name: 'Plain', dark: false, mode: 'plain' },
  effective: { name: 'Plain', dark: false, mode: 'plain' },
  source: 'default',
  invalid: false,
  description: 'The theme of the brand',
  scope: 'global',
  secret: false,
  bootOnly: false,
};

describe('typedShape', () => {
  it('gives typed fields for flat known properties and null for a free object', () => {
    expect(typedShape(BRAND)?.map((field) => [field.key, field.kind])).toEqual([
      ['name', 'text'],
      ['dark', 'boolean'],
      ['mode', 'choice'],
    ]);
    expect(typedShape({ type: 'object', schema: { properties: { nested: { type: 'object' } } } })).toBeNull();
    expect(typedShape({ type: 'json', schema: {} })).toBeNull();
  });
});

describe('Settings page with an object of a known shape', () => {
  it('edits the object in typed fields and saves the object', async () => {
    const api = fakeApi([
      (c) => (c.method === 'GET' && c.path === '/settings' ? { body: [BRAND] } : undefined),
      (c) => (c.method === 'PUT' && c.path === '/settings/brand.theme' ? { body: { key: 'brand.theme' } } : undefined),
    ]);
    render(
      <WithConsole me={meOf(WRITER)} client={api.client} history={createMemoryHistory('/settings')}>
        <Settings />
      </WithConsole>,
    );
    const card = (await screen.findByText('The theme of the brand')).closest('section') as HTMLElement;
    fireEvent.change(within(card).getByLabelText('name'), { target: { value: 'Winter' } });
    fireEvent.click(within(card).getByRole('button', { name: 'season' }));
    fireEvent.change(within(card).getByLabelText('Reason'), { target: { value: 'winter look' } });
    fireEvent.click(within(card).getByRole('button', { name: /save/i }));
    await waitFor(() => expect(api.calls.find((c) => c.method === 'PUT')?.body).toEqual({ value: { name: 'Winter', dark: false, mode: 'season' }, reason: 'winter look', scope: 'global' }));
  });
});
