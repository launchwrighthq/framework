// `lw lab open` on a copy of the playground experiments: the guards of the server, and the answer
// route that every type shares (a choice in ui, a per-case answer in model, blind pair votes in
// review), with the files it writes and the results it gives.
import { request as httpRequest } from 'node:http';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { copyLab, type OpenLab, openLab } from '../support/lab.mts';

const SLUGS = ['notes-summary', 'reply-model', 'reminder-copy'];

let scratch = '';
let root = '';
let lab: OpenLab;

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'lw-lab-server-'));
  root = await copyLab(scratch, SLUGS);
  lab = await openLab(root);
});

afterAll(async () => {
  await lab?.close();
  await rm(scratch, { recursive: true, force: true });
});

/** A raw request, so a test sets the Host header and a path that fetch would normalise. */
function raw(path: string, opts: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<{ status: number; body: string }> {
  const url = new URL(lab.origin);
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: url.hostname, port: url.port, path, method: opts.method ?? 'GET', headers: opts.headers ?? {} }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end(opts.body);
  });
}

async function answer(slug: string, body: Record<string, unknown>): Promise<Response> {
  return fetch(`${lab.origin}/lab/api/experiments/${slug}/answers`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-lab-token': lab.token },
    body: JSON.stringify(body),
  });
}

async function view(slug: string, person: string): Promise<{ complete: boolean; mine: Array<{ item: string; value: unknown }>; reopened: string[]; results: null | { perVariant: Record<string, { winRate?: number; low?: number; high?: number; count?: number }> } }> {
  return (await (await fetch(`${lab.origin}/lab/api/experiments/${slug}/answers?person=${person}`)).json()) as never;
}

describe('the Lab server guards', () => {
  it('refuses a request whose Host header is not its own address with 403', async () => {
    expect((await raw('/lab/api/experiments', { headers: { host: 'evil.test' } })).status).toBe(403);
  });

  it('answers 404 for a path segment that starts with a dot', async () => {
    expect((await raw('/lab/files/lab/.gitignore')).status).toBe(404);
  });

  it('refuses a POST without the session token with 403', async () => {
    const got = await raw('/lab/api/experiments/notes-summary/answers', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ item: 'main', kind: 'choice', value: 'a', person: 'ann' }),
    });
    expect(got.status).toBe(403);
  });
});

describe('POST /lab/api/experiments/:slug/answers', () => {
  it('writes a choice of a ui experiment, and a second answer replaces the first', async () => {
    expect((await answer('notes-summary', { item: 'main', kind: 'choice', value: 'a', person: 'ann' })).status).toBe(200);
    expect((await answer('notes-summary', { item: 'main', kind: 'choice', value: 'b', person: 'ann' })).status).toBe(200);
    expect(await readdir(join(root, 'lab', 'notes-summary', 'answers', 'ann'))).toEqual(['main.json']);
    const stored = JSON.parse(await readFile(join(root, 'lab', 'notes-summary', 'answers', 'ann', 'main.json'), 'utf8')) as Record<string, unknown>;
    expect(stored).toMatchObject({ item: 'main', kind: 'choice', value: 'b', person: 'ann' });
    expect(Object.keys(stored.files as object)).toEqual(expect.arrayContaining(['lab/notes-summary/variants/a.tsx', 'lab/notes-summary/variants/b.tsx']));
    expect((await view('notes-summary', 'ann')).results?.perVariant['b']?.count).toBe(1);
  });

  it('writes the answer about one case of the model experiment', async () => {
    expect((await answer('reply-model', { item: 'export', kind: 'choice', value: 'short', person: 'bea' })).status).toBe(200);
    expect(await readdir(join(root, 'lab', 'reply-model', 'answers', 'bea'))).toEqual(['export.json']);
  });

  it('refuses a bad answer with 400', async () => {
    expect((await answer('notes-summary', { item: 'main', kind: 'choice', value: 'zz', person: 'ann' })).status).toBe(400);
    expect((await answer('notes-summary', { item: 'main', kind: 'rating', value: 9, person: 'ann' })).status).toBe(400);
  });
});

describe('a blind review', () => {
  it('hides the results until the last answer of the person, then gives Wilson intervals', async () => {
    const items = (await (await fetch(`${lab.origin}/lab/api/experiments/reminder-copy/items?person=cy`)).json()) as { items: Array<{ id: string; sides: Array<{ side: string }> }> };
    expect(items.items.map((i) => i.id).sort()).toEqual(['inactive', 'shared']);
    expect(items.items[0]?.sides.map((s) => s.side)).toEqual(['A', 'B']);

    expect((await answer('reminder-copy', { item: 'inactive', kind: 'pair', value: 'a', person: 'cy' })).status).toBe(200);
    const half = await view('reminder-copy', 'cy');
    expect(half.results).toBeNull();
    expect(half.mine.map((a) => a.item)).toEqual(['inactive']);

    expect((await answer('reminder-copy', { item: 'shared', kind: 'pair', value: 'tie', person: 'cy' })).status).toBe(200);
    const done = await view('reminder-copy', 'cy');
    expect(done.complete).toBe(true);
    for (const variant of ['current', 'plain']) {
      const r = done.results?.perVariant[variant];
      expect(r?.low).toBeLessThanOrEqual(r?.winRate as number);
      expect(r?.high).toBeGreaterThanOrEqual(r?.winRate as number);
    }
  });

  it('opens an answer again when the item file that it judged changes', async () => {
    await fetch(`${lab.origin}/lab/api/experiments/reminder-copy/items?person=dee`);
    expect((await answer('reminder-copy', { item: 'shared', kind: 'pair', value: 'b', person: 'dee' })).status).toBe(200);
    expect((await view('reminder-copy', 'dee')).mine.map((a) => a.item)).toEqual(['shared']);
    await writeFile(join(root, 'lab', 'reminder-copy', 'items', 'shared', 'plain.txt'), 'Sam shared a note with you. Read it now.\n');
    expect(await view('reminder-copy', 'dee')).toMatchObject({ mine: [], reopened: ['shared'] });
  });
});
