"""The URL sources of a fetch, in order: the broker, a URL map, then the source of the lock.

With the broker, a blob that the store does not hold comes from a later source, and the host then
writes it back through the broker. A blob that the broker signed is already in the store, so it
is never written back.

The lock source gives a URL for two forms:

- ``hf:<org>/<repo>@<revision>``: ``https://huggingface.co/<org>/<repo>/resolve/<revision>/<path>``.
- ``https://<base>``: ``<base>/<path>``.

A gated ``hf:`` repository needs a token: ``token_source`` gives the signed URL of each file. The
token goes to ``huggingface.co`` only, and no URL and no token goes to a log line or an error.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Generator, Sequence
from pathlib import Path
from urllib.parse import quote

import httpx
from launchwright.kernel import LaunchwrightError

from .lock import LockedFile, WeightSet
from .store import UrlSigner, WriteBack

log = logging.getLogger("launchwright.weights")

HF_HOST = "huggingface.co"
_REDIRECTS = frozenset({301, 302, 303, 307, 308})
_MAX_HOPS = 5

_HF = re.compile(r"^hf:(?P<repo>[A-Za-z0-9._-]+/[A-Za-z0-9._-]+)@(?P<rev>[A-Za-z0-9._-]+)$")


def source_url(weight_set: WeightSet, file: LockedFile) -> str | None:
    """The URL of ``file`` at the source of its set, or None for a source with no URL form."""
    path = quote(file.path)
    found = _HF.match(weight_set.source)
    if found is not None:
        return f"https://huggingface.co/{found['repo']}/resolve/{found['rev']}/{path}"
    if weight_set.source.startswith("https://"):
        return f"{weight_set.source.rstrip('/')}/{path}"
    return None


class Sources:
    """A ``UrlSigner`` that asks each signer in order. ``signed_by_store`` names the blobs that
    came from the first signer when ``store_first`` is set: the broker signs only stored blobs."""

    def __init__(self, signers: Sequence[UrlSigner], *, store_first: bool = False) -> None:
        self.signers = tuple(signers)
        self.store_first = store_first
        self.signed_by_store: set[str] = set()

    def __call__(self, weight_set: WeightSet, file: LockedFile) -> str | None:
        self.signed_by_store.discard(file.sha256)
        for index, signer in enumerate(self.signers):
            url = signer(weight_set, file)
            if url is not None:
                if index == 0 and self.store_first:
                    self.signed_by_store.add(file.sha256)
                return url
        return None

    def write_back(self, upload: WriteBack) -> WriteBack:
        """``upload`` for a blob from a later source only."""

        def send(file: LockedFile, blob: Path) -> bool:
            if file.sha256 in self.signed_by_store:
                return False
            return upload(file, blob)

        return send


class _ServedUrlAuth(httpx.Auth):
    """Adds the token to a GET of a URL that ``huggingface.co`` serves itself (a small file)."""

    def __init__(self, token: str, served: set[httpx.URL]) -> None:
        self._token = token
        self._served = served

    def auth_flow(self, request: httpx.Request) -> Generator[httpx.Request, httpx.Response, None]:
        if request.url.host == HF_HOST and request.url in self._served:
            request.headers["authorization"] = f"Bearer {self._token}"
        yield request


class TokenSource:
    """A ``UrlSigner`` for a gated ``hf:`` set, with the token of an operator.

    It sends a ``HEAD`` of the resolve URL with the token and no redirect. A redirect to another
    host, such as the signed CDN URL of an LFS file, is the URL, and the token does not go there.
    A redirect on ``huggingface.co`` is followed with the token. A file that ``huggingface.co``
    serves itself (200) keeps its URL, and ``auth`` adds the token to the download of that URL
    only. An ``https://`` set gets its plain URL with no request.
    """

    def __init__(
        self, token: str, *, http: httpx.Client | None = None, timeout: float = 30.0
    ) -> None:
        self._token = token
        self._served: set[httpx.URL] = set()
        self._own_http = http is None
        self._http = http if http is not None else httpx.Client(timeout=timeout)
        self.auth: httpx.Auth = _ServedUrlAuth(token, self._served)

    def __call__(self, weight_set: WeightSet, file: LockedFile) -> str | None:
        url = source_url(weight_set, file)
        if url is None or _HF.match(weight_set.source) is None:
            return url
        return self._resolve(weight_set, file, httpx.URL(url))

    def _head(self, weight_set: WeightSet, file: LockedFile, url: httpx.URL) -> httpx.Response:
        reply = self._http.head(
            url, headers={"authorization": f"Bearer {self._token}"}, follow_redirects=False
        )
        if reply.status_code in (401, 403):
            raise LaunchwrightError(
                "weights.source.denied",
                f"{HF_HOST} refused the token for {file.path} of set {weight_set.name} "
                f"({reply.status_code}); accept the terms of the repository with that account",
                context={"set": weight_set.name, "path": file.path, "status": reply.status_code},
            )
        return reply

    def _resolve(self, weight_set: WeightSet, file: LockedFile, url: httpx.URL) -> str | None:
        for _ in range(_MAX_HOPS):
            try:
                reply = self._head(weight_set, file, url)
            except httpx.HTTPError as error:
                log.warning(
                    "weights: %s unreachable for %s of %s (%s)",
                    HF_HOST,
                    file.path,
                    weight_set.name,
                    type(error).__name__,
                )
                return None
            status = reply.status_code
            if status == 200:
                self._served.add(url)
                return str(url)
            location = reply.headers.get("location")
            if status in _REDIRECTS and location:
                target = url.join(location)
                if target.host != HF_HOST or target.scheme != "https":
                    return str(target)
                url = target
                continue
            if status == 404 or status >= 500:
                log.warning(
                    "weights: %s answered %s for %s of %s",
                    HF_HOST,
                    status,
                    file.path,
                    weight_set.name,
                )
                return None
            raise LaunchwrightError(
                "weights.source.reply",
                f"{HF_HOST} answered {status} for {file.path} of set {weight_set.name}",
                context={"set": weight_set.name, "path": file.path, "status": status},
            )
        raise LaunchwrightError(
            "weights.source.reply",
            f"{HF_HOST} redirected {file.path} of set {weight_set.name} "
            f"more than {_MAX_HOPS} times",
            context={"set": weight_set.name, "path": file.path},
        )

    def close(self) -> None:
        if self._own_http:
            self._http.close()


def token_source(token: str, *, http: httpx.Client | None = None) -> TokenSource:
    """The ``UrlSigner`` of a gated ``hf:`` set: a ``TokenSource`` with ``token``."""
    return TokenSource(token, http=http)
