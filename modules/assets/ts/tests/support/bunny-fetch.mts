// A fetch that answers as the Bunny Storage API does, for the real `BunnyStorageDriver`: files in
// memory, a directory listing with the uppercase SHA-256 of each file as its `Checksum`, and no
// user metadata.
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';

const HOST = 'https://storage.bunnycdn.com';

async function bodyBytes(body: RequestInit['body']): Promise<Buffer> {
  if (body instanceof ReadableStream) {
    const chunks: Buffer[] = [];
    for await (const chunk of Readable.fromWeb(body as never)) chunks.push(Buffer.from(chunk as Uint8Array));
    return Buffer.concat(chunks);
  }
  return Buffer.from(body as Uint8Array);
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/** The listing of the folder `dir` (empty or ending with `/`) of `zone`. */
function listing(zone: string, files: Map<string, Buffer>, dir: string): Response {
  const entries = new Map<string, Record<string, unknown>>();
  for (const [key, bytes] of files) {
    if (!key.startsWith(dir)) continue;
    const rest = key.slice(dir.length);
    const name = rest.split('/')[0] as string;
    const folder = rest.includes('/');
    entries.set(name, {
      Path: `/${zone}/${dir}`,
      ObjectName: name,
      IsDirectory: folder,
      Length: folder ? 0 : bytes.length,
      LastChanged: '2026-12-15T10:00:00.000',
      Checksum: folder ? null : createHash('sha256').update(bytes).digest('hex').toUpperCase(),
    });
  }
  return entries.size === 0 && dir !== '' ? json(404, { HttpCode: 404, Message: 'Object Not Found' }) : json(200, [...entries.values()]);
}

/** The fetch of a Bunny store zone `zone` whose files live in `files`, by key. */
export function bunnyFetch(zone: string, files: Map<string, Buffer>): typeof fetch {
  const base = `${HOST}/${zone}/`;
  const answer = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const path = decodeURIComponent(String(input).slice(base.length));
    const method = init.method ?? 'GET';
    if (method === 'PUT') {
      files.set(path, await bodyBytes(init.body));
      return json(201, { HttpCode: 201, Message: 'File uploaded.' });
    }
    if (path === '' || path.endsWith('/')) return listing(zone, files, path);
    const bytes = files.get(path);
    return bytes === undefined ? json(404, { HttpCode: 404, Message: 'Object Not Found' }) : new Response(new Uint8Array(bytes), { status: 200 });
  };
  return answer as typeof fetch;
}
