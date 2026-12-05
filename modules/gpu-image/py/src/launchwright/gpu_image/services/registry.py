"""Manifest digests from an image registry over the OCI distribution API.

``HttpRegistry.digest`` sends ``HEAD /v2/<name>/manifests/<tag>``. A 401 with a ``Bearer``
challenge gets a pull token from the token URL (``realm``) of the challenge, then the HEAD runs
once more. The login goes only to an https token URL. An error names the reference and the
status, never the login, the token or a body. ``resolve_image`` names what a new machine runs:
``img-<B>-<C>`` when the registry has it, else ``base-<B>``, as ``<repository>@<digest>``.
"""

from __future__ import annotations

import base64
import json
import re
import urllib.parse
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Protocol

from launchwright.kernel import (
    LaunchwrightError,
    ProviderCall,
    ProviderOptions,
    ProviderSend,
    provider_request,
    urllib_send,
)

from ..drivers.docker.contract import assert_repository

TIMEOUT_SECONDS = 30.0
MANIFEST_TYPES = ", ".join(
    (
        "application/vnd.oci.image.index.v1+json",
        "application/vnd.oci.image.manifest.v1+json",
        "application/vnd.docker.distribution.manifest.list.v2+json",
        "application/vnd.docker.distribution.manifest.v2+json",
    )
)
DIGEST = re.compile(r"^sha256:[0-9a-f]{64}$")
CHALLENGE = re.compile(r'(\w+)="([^"]*)"')
#: The host of Docker Hub, for a repository whose first part names no registry host.
DOCKER_HUB = "registry-1.docker.io"
UNREACHABLE = "gpu-image.registry.unreachable"
REFUSED = "gpu-image.registry.refused"
#: Every status outside 2xx: the client reads each one itself.
_ANY_STATUS = tuple(range(300, 600))


@dataclass(frozen=True)
class HttpReply:
    """One HTTP reply, in the shape of a kernel ``ProviderAnswer``. ``headers`` has lower-case
    names when ``HttpRegistry`` gives it."""

    status_code: int
    headers: Mapping[str, str] = field(default_factory=dict)
    text: str = ""


class Registry(Protocol):
    def digest(self, repository: str, tag: str) -> str | None:
        """The manifest digest of ``repository:tag``, or None when the registry has no such tag."""
        ...


def registry_path(repository: str) -> tuple[str, str]:
    """``(host, name)`` of a repository: ``ghcr.io/acme/app`` gives ``ghcr.io`` and ``acme/app``."""
    assert_repository(repository)
    head, _, rest = repository.partition("/")
    if rest and ("." in head or ":" in head or head == "localhost"):
        return head, rest
    return DOCKER_HUB, repository if "/" in repository else f"library/{repository}"


def _refused(ref: str, why: str, status: int | None = None) -> LaunchwrightError:
    return LaunchwrightError(
        REFUSED, f"the registry refused {ref}: {why}", context={"ref": ref, "status": status}
    )


@dataclass
class HttpRegistry:
    """Digest lookups with an optional pull login. ``send`` is the send function of the kernel
    ``provider_request``; tests replace it with recorded replies."""

    username: str = ""
    password: str = field(default="", repr=False)
    send: ProviderSend = urllib_send
    timeout_seconds: float = TIMEOUT_SECONDS
    """Seconds per request: ``gpu.images.registryTimeoutSeconds`` of the gpu provider."""

    def _call(
        self, method: str, url: str, headers: Mapping[str, str], accept: str, ref: str
    ) -> HttpReply:
        """One request through ``provider_request``, which follows no redirect, so the login and
        the pull token reach no other host. A status of 300 or more is a reply, not an error."""
        if not url.startswith("https://"):
            raise ValueError(f"the registry client sends https requests only: {url}")
        call = ProviderCall(url, method=method, headers=headers)
        options = ProviderOptions(
            area="gpu-image.registry",
            supplier="registry",
            allow=_ANY_STATUS,
            expect="raw",
            accept=accept,
            timeout_ms=int(self.timeout_seconds * 1000),
        )
        try:
            answer = provider_request(self.send, call, options).body
        except LaunchwrightError as error:
            raise LaunchwrightError(
                UNREACHABLE, f"the registry of {ref} did not answer", context={"ref": ref}
            ) from (error.__cause__ or error)
        found = {k.lower(): v for k, v in answer.headers.items()}
        return HttpReply(answer.status_code, found, answer.text)

    def _token(self, challenge: str, name: str, ref: str) -> str | None:
        """A pull token from the token URL of a ``Bearer`` challenge, or None for another scheme."""
        if not challenge.lower().startswith("bearer "):
            return None
        params = dict(CHALLENGE.findall(challenge))
        realm = params.pop("realm", "")
        if not realm.startswith("https://"):
            raise _refused(ref, "the token URL is not https")
        params.setdefault("scope", f"repository:{name}:pull")
        headers: dict[str, str] = {}
        if self.password:
            login = f"{self.username or 'token'}:{self.password}".encode()
            headers["Authorization"] = "Basic " + base64.b64encode(login).decode()
        url = f"{realm}?{urllib.parse.urlencode(params, safe=':/')}"
        reply = self._call("GET", url, headers, "application/json", ref)
        if reply.status_code != 200:
            raise _refused(ref, "no pull token", reply.status_code)
        try:
            body = json.loads(reply.text)
        except ValueError as error:
            raise _refused(ref, "the token reply is not JSON", reply.status_code) from error
        token = (body.get("token") or body.get("access_token")) if isinstance(body, dict) else None
        if not isinstance(token, str) or not token:
            raise _refused(ref, "the token reply holds no token", reply.status_code)
        return token

    def digest(self, repository: str, tag: str) -> str | None:
        host, name = registry_path(repository)
        ref = f"{repository}:{tag}"
        url = f"https://{host}/v2/{name}/manifests/{tag}"
        reply = self._call("HEAD", url, {}, MANIFEST_TYPES, ref)
        if reply.status_code == 401:
            token = self._token(reply.headers.get("www-authenticate", ""), name, ref)
            if token is not None:
                bearer = {"Authorization": f"Bearer {token}"}
                reply = self._call("HEAD", url, bearer, MANIFEST_TYPES, ref)
        if reply.status_code == 404:
            return None
        if reply.status_code != 200:
            raise _refused(ref, "the manifest lookup failed", reply.status_code)
        found = reply.headers.get("docker-content-digest", "")
        if not DIGEST.fullmatch(found):
            raise _refused(ref, "the reply names no sha256 digest", reply.status_code)
        return found


@dataclass(frozen=True)
class ResolvedImage:
    """The tag that the registry has and its manifest digest."""

    repository: str
    tag: str
    digest: str

    @property
    def ref(self) -> str:
        """``<repository>@<digest>``: the reference that a machine pulls."""
        return f"{self.repository}@{self.digest}"


def resolve_image(
    registry: Registry, repository: str, base: str, code: str | None = None
) -> ResolvedImage | None:
    """``img-<base>-<code>`` when the registry has it, else ``base-<base>``, else None."""
    tags = ([f"img-{base}-{code}"] if code else []) + [f"base-{base}"]
    for tag in tags:
        found = registry.digest(repository, tag)
        if found is not None:
            return ResolvedImage(repository, tag, found)
    return None
