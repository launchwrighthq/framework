import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { type HandlerArgs, HttpError } from '@launchwrighthq/http';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type LocalGrant, LocalStorageDriver, verifyLocalSignature } from '../../drivers/storage/local.mts';
import { STORAGE } from '../../tokens.mts';

/** The `local` driver when it signs URLs, else 404. */
function localDriver(args: HandlerArgs): { driver: LocalStorageDriver; secret: string } {
  const driver = args.ctx.get(STORAGE).driver('local');
  if (!(driver instanceof LocalStorageDriver) || driver.config.signingKey === undefined) {
    throw new HttpError(404, 'http.not_found', 'Not found');
  }
  return { driver, secret: driver.config.signingKey };
}

/** The object key: the request path after the route prefix. */
function keyOf(args: HandlerArgs): string {
  const route = args.ctx.route;
  const base = route === undefined ? '' : route.path.replace(/\*$/, '');
  return args.ctx.url.pathname.slice(base.length);
}

function grantOf(args: HandlerArgs, key: string, secret: string, method: 'GET' | 'PUT'): LocalGrant {
  const grant = key === '' ? null : verifyLocalSignature(args.ctx.url, key, { secret, method });
  if (grant === null) throw new HttpError(403, 'http.storage.denied', 'The storage URL is not valid or has expired');
  return grant;
}

function badKey(err: unknown): never {
  if (err instanceof LaunchwrightError && err.code === 'storage.key.invalid') {
    throw new HttpError(400, 'http.storage.key', 'The storage key is not valid', { cause: err });
  }
  throw err;
}

/** `GET /_lw/storage/<key>`: serves an object of the `local` driver after `verifyLocalSignature`. */
export async function serveObject(args: HandlerArgs): Promise<Response> {
  const { driver, secret } = localDriver(args);
  const key = keyOf(args);
  grantOf(args, key, secret, 'GET');
  const info = await driver.head(key).catch(badKey);
  const body = info === null ? null : await driver.get(key);
  if (info === null || body === null) throw new HttpError(404, 'http.storage.missing', 'The object does not exist');
  return new Response(Readable.toWeb(body) as ReadableStream, {
    headers: {
      'content-type': info.contentType ?? 'application/octet-stream',
      'content-length': String(info.size),
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, no-store',
    },
  });
}

/** `PUT /_lw/storage/<key>`: writes an object through the `local` driver after `verifyLocalSignature`. */
export async function receiveObject(args: HandlerArgs): Promise<Response> {
  const { driver, secret } = localDriver(args);
  const key = keyOf(args);
  const grant = grantOf(args, key, secret, 'PUT');
  const sent = args.ctx.req.headers.get('content-type') ?? undefined;
  if (grant.contentType !== undefined && sent?.toLowerCase() !== grant.contentType.toLowerCase()) {
    throw new HttpError(403, 'http.storage.content_type', `The upload must have the content type ${grant.contentType}`);
  }
  const stream = args.ctx.req.body;
  const body = stream === null ? new Uint8Array() : Readable.fromWeb(stream as NodeReadableStream<Uint8Array>);
  const contentType = grant.contentType ?? sent;
  await driver.put(key, body, contentType !== undefined ? { contentType } : {}).catch(badKey);
  return new Response(null, { status: 200 });
}
