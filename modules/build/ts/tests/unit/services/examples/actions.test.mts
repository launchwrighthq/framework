import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { actionsPath, actionUrlPath, type ExampleAction, loadActions, loadReads } from '../../../../src/services/examples/actions.mts';
import type { ApiCapture } from '../../../../src/services/examples/fixtures.mts';
import { makeExampleEntry } from '../../../support/examples.mts';

const approve: ExampleAction = {
  page: '/approvals',
  label: 'Approve',
  method: 'POST',
  path: '/v1/console/approvals/:id/review',
  row: { list: '/v1/console/approvals', where: { state: 'pending' }, key: 'id' },
  body: { decision: 'approve' },
};

function list(rows: unknown[], query = ''): ApiCapture {
  return { method: 'GET', path: '/v1/console/approvals', query, status: 200, body: { rows }, route: '/approvals' };
}

async function actionsFile(text: string): Promise<string> {
  const root = await tmpDir();
  await mkdir(join(root, 'examples', 'admin'), { recursive: true });
  await writeFile(join(root, 'examples', 'admin', 'actions.json'), text);
  return actionsPath(root, makeExampleEntry());
}

describe('actionsPath', () => {
  it('names actions.json beside the fixture folder', () => {
    expect(actionsPath('/project', makeExampleEntry())).toBe('/project/examples/admin/actions.json');
  });
});

describe('loadActions', () => {
  it('reads the actions with the row defaults set', async () => {
    const { row, ...rest } = approve;
    const file = await actionsFile(JSON.stringify({ actions: [{ ...rest, row: { list: row?.list } }] }));
    expect(await loadActions(file)).toEqual([{ ...rest, row: { list: '/v1/console/approvals', where: {}, key: 'id' } }]);
  });

  it('gives no action when the file does not exist', async () => {
    expect(await loadActions(join(await tmpDir(), 'actions.json'))).toEqual([]);
  });

  it('refuses an action that names :id with no id and no row', async () => {
    const file = await actionsFile(JSON.stringify({ actions: [{ page: '/', label: 'Save', method: 'PUT', path: '/v1/console/preferences/:id' }] }));
    await expect(loadActions(file)).rejects.toMatchObject({ code: 'build.example.actions', message: `Action "Save" of ${file} names :id and has no id or row.` });
  });

  it('refuses a method that does not write', async () => {
    const file = await actionsFile(JSON.stringify({ actions: [{ page: '/', label: 'Read', method: 'GET', path: '/v1/x' }] }));
    await expect(loadActions(file)).rejects.toMatchObject({ code: 'build.example.actions' });
  });
});

describe('loadReads', () => {
  it('reads the GET calls of the file with the row defaults set', async () => {
    const file = await actionsFile(JSON.stringify({ actions: [], reads: [{ page: '/approvals', label: 'Open approval', path: '/v1/console/approvals/:id', row: { list: '/v1/console/approvals' } }] }));
    expect(await loadReads(file)).toEqual([{ page: '/approvals', label: 'Open approval', path: '/v1/console/approvals/:id', row: { list: '/v1/console/approvals', where: {}, key: 'id' } }]);
  });

  it('gives no read when the file names only actions', async () => {
    expect(await loadReads(await actionsFile(JSON.stringify({ actions: [approve] })))).toEqual([]);
  });

  it('refuses a read that sends a body', async () => {
    const file = await actionsFile(JSON.stringify({ actions: [], reads: [{ page: '/', label: 'Open', path: '/v1/x', body: {} }] }));
    await expect(loadReads(file)).rejects.toMatchObject({ code: 'build.example.actions' });
  });
});

describe('actionUrlPath', () => {
  it('fills :id with the first recorded row that matches the filter', () => {
    const reads = [list([{ id: 'a1', state: 'approved' }]), list([{ id: 'a2', state: 'approved' }, { id: 'a3', state: 'pending' }], 'page=2')];
    expect(actionUrlPath(approve, reads)).toBe('/v1/console/approvals/a3/review');
  });

  it('reads the rows of a list answer that names its array field', () => {
    const revoke: ExampleAction = { page: '/security', label: 'Sign out', method: 'POST', path: '/auth/sessions/:id/revoke', row: { list: '/auth/sessions', where: { current: false }, key: 'id' } };
    const sessions: ApiCapture = { method: 'GET', path: '/auth/sessions', query: '', status: 200, body: { sessions: [{ id: 's1', current: true }, { id: 's2', current: false }], timezone: 'UTC' }, route: '/security' };
    expect(actionUrlPath(revoke, [sessions])).toBe('/auth/sessions/s2/revoke');
  });

  it('fills :id with the id of the action when it names one', () => {
    expect(actionUrlPath({ page: '/', label: 'Save layout', method: 'PUT', path: '/v1/console/preferences/:id', id: 'dashboard.layout' }, [])).toBe('/v1/console/preferences/dashboard.layout');
  });

  it('throws build.example.action when no recorded row matches', () => {
    expect(() => actionUrlPath(approve, [list([{ id: 'a1', state: 'approved' }])])).toThrow(expect.objectContaining({ code: 'build.example.action' }));
  });
});
