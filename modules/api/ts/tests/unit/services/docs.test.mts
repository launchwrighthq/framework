import { routes } from '@launchwrighthq/http';
import { describe, expect, it } from 'vitest';
import { buildCatalogue, docsPages, endpoint, endpointMarkdown, openApiDocument, z } from '../../../src/index.mts';

const createAlias = endpoint({
  summary: 'Create an alias',
  input: z.object({ local: z.string() }),
  output: z.object({ id: z.string(), address: z.string() }),
  permission: 'aliases.write',
  status: 201,
  examples: [{ title: 'A new alias', input: { local: 'shop' }, output: { id: 'a1', address: 'shop@example.com' } }],
  errors: [{ status: 409, code: 'address_taken', description: 'The address is taken.' }],
  handle: ({ input }) => ({ id: 'a1', address: `${input.local}@example.com` }),
});

const catalogue = buildCatalogue([routes((r) => r.api({ version: 'v1', auth: 'api-key' }, (a) => a.post('/aliases', createAlias)))]);
const entry = catalogue.entries[0]!;

describe('endpointMarkdown', () => {
  it('renders the status, the examples and the error table', () => {
    const md = endpointMarkdown(entry);
    expect(md).toContain('**Answer** (201)');
    expect(md).toContain('**Example: A new alias**');
    expect(md).toContain('"local": "shop"');
    expect(md).toContain('Answer (201):');
    expect(md).toContain('| 409 | `address_taken` | The address is taken. |');
  });
});

describe('openApiDocument', () => {
  it('puts the examples on the request and the answer and lists each error', () => {
    const doc = openApiDocument(catalogue, 'v1', { title: 'API', baseUrl: 'https://api.example.com' }) as {
      paths: Record<string, Record<string, { requestBody: any; responses: Record<string, any> }>>;
    };
    const op = doc.paths['/v1/aliases']!.post!;
    expect(op.responses['200']).toBeUndefined();
    expect(op.responses['201'].content['application/json'].examples).toEqual({ 'A new alias': { value: { id: 'a1', address: 'shop@example.com' } } });
    expect(op.requestBody.content['application/json'].examples).toEqual({ 'A new alias': { value: { local: 'shop' } } });
    expect(op.responses['409'].description).toBe('`address_taken`: The address is taken.');
  });
});

const renameAlias = endpoint({
  title: 'Rename an alias',
  summary: 'Gives an alias a new local part.',
  input: z.object({ id: z.string(), local: z.string(), notify: z.string().optional() }),
  permission: 'aliases.write',
  examples: [{ title: 'By parts', params: { id: 'a 1' }, query: { notify: 'no' }, body: { local: 'shop' }, output: { id: 'a 1' } }],
  handle: ({ input }) => ({ id: input.id }),
});
const titled = buildCatalogue([routes((r) => r.api({ version: 'v1' }, (a) => a.post('/aliases/:id', renameAlias)))]);

describe('endpoint title and split examples', () => {
  it('heads the page with the title and keeps the summary below it', () => {
    const md = endpointMarkdown(titled.entries[0]!);
    expect(md.startsWith('## Rename an alias\n\nGives an alias a new local part.\n\n`POST /v1/aliases/:id`')).toBe(true);
    expect(docsPages(titled)[0]).toMatchObject({ title: 'Rename an alias', summary: 'Gives an alias a new local part.' });
    expect(docsPages(catalogue)[0]).not.toHaveProperty('title');
  });

  it('renders an example given by params, query and body', () => {
    const md = endpointMarkdown(titled.entries[0]!);
    expect(md).toContain('```http\nPOST /v1/aliases/a%201?notify=no\n```\n\n```json\n{\n  "local": "shop"\n}\n```');
    const doc = openApiDocument(titled, 'v1', { title: 'API', baseUrl: 'https://api.example.com' }) as { paths: Record<string, Record<string, { requestBody: any }>> };
    expect(doc.paths['/v1/aliases/{id}']!.post!.requestBody.content['application/json'].examples).toEqual({ 'By parts': { value: { local: 'shop' } } });
  });
});

describe('the access rule of a route', () => {
  const plain = endpoint({ summary: 'Read it', permission: null, handle: () => null });
  const own = endpoint({ summary: 'Own it', permission: 'aliases.read', handle: () => null });
  const cat = buildCatalogue([
    routes((r) =>
      r.api({ version: 'v1' }, (a) => {
        a.get('/open', plain);
        a.get('/signed', plain, { auth: ['session', 'api-key'] });
        a.get('/guarded', plain, { auth: 'session', permission: 'admin.read' });
        a.get('/both', own, { permission: 'admin.read' });
      }),
    ),
  ]);
  const doc = openApiDocument(cat, 'v1', { title: 'API', baseUrl: 'https://api.example.com' }) as { paths: Record<string, Record<string, Record<string, any>>> };
  const facts = (path: string): unknown[] => {
    const op = doc.paths[path]!.get!;
    const page = docsPages(cat).find((p) => p.path === path)!;
    return [op['x-permission'], Object.keys(op.responses), page.permission, page.markdown.split('\n').find((l) => l.startsWith('Permission:'))];
  };

  it('shows the permission and the auth of the route guard in OpenAPI and in the docs', () => {
    expect(facts('/v1/open')).toEqual([null, ['200'], null, 'Permission: none (public).']);
    expect(facts('/v1/signed')).toEqual([null, ['200', '401', '403'], null, 'Permission: none. Auth: `session` or `api-key`.']);
    expect(facts('/v1/guarded')).toEqual(['admin.read', ['200', '401', '403'], 'admin.read', 'Permission: `admin.read`.']);
    expect(facts('/v1/both')).toEqual(['aliases.read', ['200', '401', '403'], 'aliases.read', 'Permission: `aliases.read`.']);
  });
});
