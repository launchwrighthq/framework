import { Readable } from 'node:stream';
import { type HandlerArgs, HttpError } from '@launchwrighthq/http';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { URL_FORMATS } from '../services/renderer.mts';
import { RENDERER } from '../tokens.mts';

const FILE = /^([0-9a-f]{64})\.([a-z]{3,4})$/;

function notFound(): HttpError {
  return new HttpError(404, 'renderer.og.not_found', 'No such image');
}

/**
 * `GET <prefix>/:template/:hash.:ext`: the og image of props that `url()` stored.
 * An unknown template, an unknown hash, a bad file name or extension gives 404. Stored props that
 * the schema of the template refuses now give 400. The image is rendered on the first request and
 * served from storage after that, with an immutable cache header.
 */
export async function serveOg(args: HandlerArgs): Promise<Response> {
  const { template = '', file = '' } = args.ctx.params;
  const m = FILE.exec(file);
  const hash = m?.[1];
  const ext = m?.[2];
  const format = ext !== undefined && Object.hasOwn(URL_FORMATS, ext) ? URL_FORMATS[ext] : undefined;
  if (hash === undefined || format === undefined) throw notFound();
  const renderer = args.ctx.get(RENDERER);
  if (!renderer.has(template)) throw notFound();
  const record = await renderer.resolve(template, hash);
  if (record === null) throw notFound();
  const etag = `"${hash}.${ext}"`;
  if (args.ctx.req.headers.get('if-none-match') === etag) {
    return new Response(null, { status: 304, headers: { etag, 'cache-control': renderer.config.cacheControl } });
  }
  let img: Awaited<ReturnType<typeof renderer.open>>;
  try {
    img = await renderer.open(template, record.p, { locale: record.l, format });
  } catch (err) {
    if (err instanceof LaunchwrightError && err.code === 'renderer.props.invalid') {
      throw new HttpError(400, 'renderer.og.props', 'The stored props are not valid for this template', { cause: err });
    }
    if (err instanceof LaunchwrightError && err.code === 'renderer.template.unknown') throw notFound();
    throw err;
  }
  const body = img.body instanceof Uint8Array ? new Uint8Array(img.body) : (Readable.toWeb(img.body) as ReadableStream);
  return new Response(body, {
    headers: {
      'content-type': img.contentType,
      'cache-control': renderer.config.cacheControl,
      etag,
      'x-content-type-options': 'nosniff',
    },
  });
}
