// `GET /openapi/:file`, `GET /docs/:file`, `GET /docs/:version/:file` and `GET /llms.txt`.
import { HttpError, type HandlerFn, type RequestContext } from '@launchwrighthq/http';
import type { Catalogue } from '../services/catalogue.mts';
import { llmsTxt, endpointMarkdown, versionMarkdown } from '../services/docs.mts';
import { apiSettings } from '../services/endpoint.mts';
import { openApiDocument } from '../services/openapi.mts';

/** The public origin: config `api.baseUrl`, else the request origin. */
export function originOf(ctx: RequestContext): string {
  return (apiSettings(ctx.container).baseUrl ?? ctx.url.origin).replace(/\/+$/, '');
}

const notFound = (): HttpError => new HttpError(404, 'http.not_found', 'Not found');

/** The version of a `<version><suffix>` file name, when the catalogue has it and it is not retired. */
function versionOf(ctx: RequestContext, catalogue: Catalogue, file: string | undefined, suffix: string): string {
  if (file === undefined || !file.endsWith(suffix)) throw notFound();
  const version = file.slice(0, -suffix.length);
  if (!catalogue.versions.includes(version) || apiSettings(ctx.container).versions[version]?.status === 'retired') throw notFound();
  return version;
}

const markdown = (text: string): Response => new Response(text, { headers: { 'content-type': 'text/markdown; charset=utf-8' } });

export function openApiHandler(catalogue: Catalogue): HandlerFn {
  return ({ ctx }) => {
    const version = versionOf(ctx, catalogue, ctx.params.file, '.json');
    const cfg = apiSettings(ctx.container);
    const state = cfg.versions[version];
    return openApiDocument(catalogue, version, {
      title: cfg.title,
      description: cfg.description,
      baseUrl: originOf(ctx),
      ...(state !== undefined ? { state } : {}),
    });
  };
}

export function versionDocsHandler(catalogue: Catalogue, prefix: string): HandlerFn {
  return ({ ctx }) => {
    const version = versionOf(ctx, catalogue, ctx.params.file, '.md');
    const cfg = apiSettings(ctx.container);
    return markdown(versionMarkdown(catalogue, version, { title: cfg.title, description: cfg.description, baseUrl: `${originOf(ctx)}${prefix}`, versions: cfg.versions }));
  };
}

export function endpointDocsHandler(catalogue: Catalogue): HandlerFn {
  return ({ ctx }) => {
    const version = versionOf(ctx, catalogue, `${ctx.params.version ?? ''}.md`, '.md');
    const file = ctx.params.file ?? '';
    const entry = file.endsWith('.md') ? catalogue.tool(file.slice(0, -3)) : undefined;
    if (entry === undefined || entry.version !== version) throw notFound();
    return markdown(endpointMarkdown(entry, 1));
  };
}

export function llmsHandler(catalogue: Catalogue, prefix: string): HandlerFn {
  return ({ ctx }) => {
    const cfg = apiSettings(ctx.container);
    return markdown(llmsTxt(catalogue, { title: cfg.title, description: cfg.description, baseUrl: `${originOf(ctx)}${prefix}`, versions: cfg.versions }));
  };
}
