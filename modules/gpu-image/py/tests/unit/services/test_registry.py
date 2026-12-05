"""Registry digest resolve: the token flow, the tag order and the errors, on recorded replies."""

from __future__ import annotations

import base64
from collections.abc import Mapping

import pytest
from launchwright.gpu_image import HttpRegistry, HttpReply, registry_path, resolve_image
from launchwright.gpu_image.testing import FakeRegistry
from launchwright.kernel import LaunchwrightError

from ...support.registry import recorded

REPOSITORY = "ghcr.io/acme/app-gpu"
BASE = "0123456789ab"
CODE = "ba9876543210"
OTHER = "ffffffffffff"
PASSWORD = "ghp-test-not-a-token"
IMAGE_DIGEST = "sha256:" + "a1" * 32
BASE_DIGEST = "sha256:" + "b2" * 32


def test_resolves_the_image_tag_with_a_pull_token_of_the_challenge() -> None:
    fetch = recorded()
    registry = HttpRegistry("bot", PASSWORD, fetch=fetch)
    found = resolve_image(registry, REPOSITORY, BASE, CODE)
    assert found is not None
    assert (found.tag, found.digest) == (f"img-{BASE}-{CODE}", IMAGE_DIGEST)
    assert found.ref == f"{REPOSITORY}@{IMAGE_DIGEST}"
    head, token, again = fetch.sent
    assert "Authorization" not in head.headers
    assert token.url.startswith("https://ghcr.io/token?")
    assert "scope=repository:acme/app-gpu:pull" in token.url
    login = base64.b64encode(f"bot:{PASSWORD}".encode()).decode()
    assert token.headers["Authorization"] == f"Basic {login}"
    assert again.headers["Authorization"].startswith("Bearer ")
    assert "index.v1+json" in again.headers["Accept"]


def test_falls_back_to_the_base_tag_when_the_code_has_no_image() -> None:
    found = resolve_image(HttpRegistry(fetch=recorded()), REPOSITORY, BASE, OTHER)
    assert found is not None
    assert (found.tag, found.digest) == (f"base-{BASE}", BASE_DIGEST)


def test_a_pool_without_a_code_looks_up_the_base_tag_only() -> None:
    registry = FakeRegistry({(REPOSITORY, f"base-{BASE}"): BASE_DIGEST})
    found = resolve_image(registry, REPOSITORY, BASE)
    assert found is not None
    assert found.ref == f"{REPOSITORY}@{BASE_DIGEST}"
    assert registry.lookups == [(REPOSITORY, f"base-{BASE}")]


def test_neither_tag_gives_none() -> None:
    assert resolve_image(FakeRegistry(), REPOSITORY, BASE, CODE) is None


def reply(status: int, headers: Mapping[str, str] | None = None) -> HttpRegistry:
    return HttpRegistry("bot", PASSWORD, fetch=lambda *_: HttpReply(status, dict(headers or {})))


def test_a_server_error_is_a_refusal_that_names_no_login() -> None:
    with pytest.raises(LaunchwrightError) as info:
        reply(500).digest(REPOSITORY, f"base-{BASE}")
    assert info.value.code == "gpu-image.registry.refused"
    assert info.value.context["status"] == 500
    assert PASSWORD not in str(info.value)
    assert PASSWORD not in str(info.value.context)


def test_a_reply_without_a_sha256_digest_is_refused() -> None:
    with pytest.raises(LaunchwrightError) as info:
        reply(200, {"docker-content-digest": "md5:abc"}).digest(REPOSITORY, f"base-{BASE}")
    assert info.value.code == "gpu-image.registry.refused"


def test_a_token_realm_over_http_is_refused_before_the_login_goes_out() -> None:
    sent: list[str] = []

    def fetch(method: str, url: str, headers: Mapping[str, str]) -> HttpReply:
        sent.append(url)
        return HttpReply(401, {"www-authenticate": 'Bearer realm="http://evil.test/token"'})

    with pytest.raises(LaunchwrightError) as info:
        HttpRegistry("bot", PASSWORD, fetch=fetch).digest(REPOSITORY, f"base-{BASE}")
    assert info.value.code == "gpu-image.registry.refused"
    assert sent == [f"https://ghcr.io/v2/acme/app-gpu/manifests/base-{BASE}"]


def test_a_redirect_is_a_refusal_and_sends_nothing_to_its_target() -> None:
    sent: list[str] = []

    def fetch(method: str, url: str, headers: Mapping[str, str]) -> HttpReply:
        sent.append(url)
        return HttpReply(302, {"location": "https://evil.test/v2/"})

    with pytest.raises(LaunchwrightError) as info:
        HttpRegistry("bot", PASSWORD, fetch=fetch).digest(REPOSITORY, f"base-{BASE}")
    assert (info.value.code, info.value.context["status"]) == ("gpu-image.registry.refused", 302)
    assert sent == [f"https://ghcr.io/v2/acme/app-gpu/manifests/base-{BASE}"]


def test_a_registry_that_does_not_answer_is_unreachable() -> None:
    def fetch(method: str, url: str, headers: Mapping[str, str]) -> HttpReply:
        raise OSError("connection refused")

    with pytest.raises(LaunchwrightError) as info:
        HttpRegistry(fetch=fetch).digest(REPOSITORY, f"base-{BASE}")
    assert info.value.code == "gpu-image.registry.unreachable"
    assert isinstance(info.value.__cause__, OSError)


@pytest.mark.parametrize(
    ("repository", "expected"),
    [
        ("ghcr.io/acme/app-gpu", ("ghcr.io", "acme/app-gpu")),
        ("localhost:5000/app", ("localhost:5000", "app")),
        ("acme/app", ("registry-1.docker.io", "acme/app")),
        ("python", ("registry-1.docker.io", "library/python")),
    ],
)
def test_registry_path_splits_the_host_from_the_name(
    repository: str, expected: tuple[str, str]
) -> None:
    assert registry_path(repository) == expected
