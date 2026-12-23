// The Python client of the API catalogue, written by `lw contract` next to the
// generated `tables.py` of the Python app. One class per version and resource, one method per
// endpoint, with the same names as the TS client in snake case.
import { pascal, snake as snakeWords } from '@launchwrighthq/kernel/text';
import type { Catalogue, CatalogueEntry } from './catalogue.mts';
import { clientName } from './client.mts';
import type { UploadKind } from './endpoint.mts';
import { jsonSchema } from './openapi.mts';

const PY_KEYWORDS = new Set([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except',
  'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try',
  'while', 'with', 'yield',
]);

/** `notesList` gives `notes_list`; a Python keyword gets a trailing underscore. */
export function snake(name: string): string {
  const out = snakeWords(name);
  return PY_KEYWORDS.has(out) ? `${out}_` : out;
}

/** The class name of `[version, resource]`: `['v1', 'notesList']` gives `V1NotesList`. */
const className = (parts: string[]): string => parts.map(pascal).join('');

/** A line past the 100 columns of ruff gets `# noqa: E501`: a summary or a path can be long. */
const fit = (line: string): string => (line.length > 100 ? `${line}  # noqa: E501` : line);

/** A Python string literal. */
const str = (text: string): string => JSON.stringify(text);

const RUNTIME = `def _text(value: Any) -> str:
    """A value of the path or the query. A number is a plain decimal, never 1e-05."""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float):
        value = Decimal(repr(value))
    if isinstance(value, Decimal):
        return format(value, "f")
    return json.dumps(value) if isinstance(value, (dict, list)) else str(value)


class ApiClientError(Exception):
    """A refusal of the API: the HTTP status and the error code of the body."""

    def __init__(self, status: int, code: str, message: str, body: Any) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.body = body


class _Transport:
    def __init__(self, base_url: str, headers: Mapping[str, str], client: httpx.Client) -> None:
        self._base_url = base_url.rstrip("/")
        self._headers = dict(headers)
        self._client = client

    def call(
        self,
        method: str,
        path: str,
        data: Mapping[str, Any] | None,
        idempotency_key: str | None,
        content: bytes | Iterable[bytes] | None = None,
        files: Mapping[str, Any] | None = None,
    ) -> Any:
        rest = dict(data or {})

        def fill(match: re.Match[str]) -> str:
            value = rest.pop(match.group(1), None)
            if value is None:
                raise TypeError(f"Missing path parameter {match.group(1)}")
            return quote(_text(value), safe="")

        url = self._base_url + re.sub(r":([A-Za-z0-9_]+)", fill, path)
        headers = {"accept": "application/json", **self._headers}
        if idempotency_key is not None and method != "GET":
            headers["idempotency-key"] = idempotency_key
        params = {k: _text(v) for k, v in rest.items() if v is not None}
        if content is not None:
            headers.setdefault("content-type", "application/octet-stream")
            res = self._client.request(
                method, url, params=params, content=content, headers=headers
            )
        elif files is not None:
            res = self._client.request(method, url, params=params, files=files, headers=headers)
        elif method in ("GET", "DELETE"):
            res = self._client.request(method, url, params=params, headers=headers)
        else:
            res = self._client.request(method, url, json=rest, headers=headers)
        if res.status_code == 204:
            return None
        body: Any = res.json() if "json" in res.headers.get("content-type", "") else res.text
        if res.is_error:
            error = body.get("error") if isinstance(body, dict) else None
            code = error.get("code") if isinstance(error, dict) else None
            message = error.get("message") if isinstance(error, dict) else None
            raise ApiClientError(
                res.status_code,
                code if isinstance(code, str) else "http.error",
                message if isinstance(message, str) else res.reason_phrase,
                body,
            )
        return body
`;

/** The file argument of an upload method, and how it goes to the transport. */
const UPLOAD_ARG: Readonly<Record<UploadKind, { param: string; pass: string }>> = {
  binary: { param: 'content: bytes | Iterable[bytes]', pass: ', content=content' },
  multipart: { param: 'files: Mapping[str, Any]', pass: ', files=files' },
};

/** The lines of one method. The line breaks are those of `ruff format`: one line when it fits in 100 columns. */
function methodSource(entry: CatalogueEntry, action: string): string[] {
  const { input, summary, upload } = entry.endpoint;
  const required = (jsonSchema(input, 'input').required ?? []).length > 0;
  const file = upload === undefined ? undefined : UPLOAD_ARG[upload];
  const params = ['self', ...(file === undefined ? [] : [file.param]), required ? 'data: Mapping[str, Any]' : 'data: Mapping[str, Any] | None = None', ...(file === undefined ? ['*', 'idempotency_key: str | None = None'] : [])];
  const line = `        ${params.join(', ')}`;
  const head = `    def ${snake(action)}(${params.join(', ')}) -> Any:`;
  const broken = line.length <= 100 ? [line] : params.map((p) => `        ${p},`);
  return [
    ...(head.length <= 100 ? [head] : [`    def ${snake(action)}(`, ...broken, '    ) -> Any:']),
    fit(`        """${summary.replace(/"""/g, "'''").replace(/\\/g, '\\\\')}: \`${entry.method} ${entry.path}\`."""`),
    fit(`        return self._t.call(${str(entry.method)}, ${str(entry.path)}, data, ${file === undefined ? 'idempotency_key' : `None${file.pass}`})`),
    '',
  ];
}

/** The Python source of the client of every versioned entry. Call `renderClient` first: it refuses two entries with one client name. */
export function renderPythonClient(catalogue: Catalogue): string {
  const tree = new Map<string, Map<string, string[]>>();
  for (const version of catalogue.versions) {
    for (const entry of catalogue.of(version)) {
      const [resource, action] = clientName(entry);
      const byVersion = tree.get(version) ?? new Map<string, string[]>();
      const methods = byVersion.get(resource) ?? [];
      methods.push(...methodSource(entry, action));
      byVersion.set(resource, methods);
      tree.set(version, byVersion);
    }
  }
  const classes: string[] = [];
  const versions: Array<[string, string]> = [];
  for (const [version, resources] of tree) {
    const members: Array<[string, string]> = [];
    for (const [resource, methods] of resources) {
      const name = `_${className([version, resource])}`;
      classes.push(`class ${name}:`, '    def __init__(self, t: _Transport) -> None:', '        self._t = t', '', ...methods, '');
      members.push([snake(resource), name]);
    }
    const name = `_${className([version])}`;
    classes.push(`class ${name}:`, '    def __init__(self, t: _Transport) -> None:', ...members.map(([attr, cls]) => `        self.${attr} = ${cls}(t)`), '', '');
    versions.push([snake(version), name]);
  }
  return [
    '"""Generated by `lw contract` from the API catalogue. Do not edit."""',
    '',
    'from __future__ import annotations',
    '',
    'import json',
    'import re',
    'from collections.abc import Iterable, Mapping',
    'from decimal import Decimal',
    'from typing import Any',
    'from urllib.parse import quote',
    '',
    'import httpx',
    '',
    '__all__ = ["ApiClient", "ApiClientError"]',
    '',
    '',
    RUNTIME,
    '',
    ...classes,
    'class ApiClient:',
    '    """The client: one attribute per version, one per resource, one method per endpoint."""',
    '',
    '    def __init__(',
    '        self,',
    '        base_url: str,',
    '        *,',
    '        headers: Mapping[str, str] | None = None,',
    '        client: httpx.Client | None = None,',
    '    ) -> None:',
    '        t = _Transport(base_url, headers or {}, client if client is not None else httpx.Client())',
    ...versions.map(([attr, cls]) => `        self.${attr} = ${cls}(t)`),
    '',
  ].join('\n');
}
