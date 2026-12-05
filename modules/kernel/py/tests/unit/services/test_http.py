import urllib.error
import urllib.request
from collections.abc import Callable, Iterator
from http.server import BaseHTTPRequestHandler

import pytest
from launchwright.kernel import no_redirect_opener

from ...support.loopback import Answer, loopback_servers


@pytest.fixture
def serve() -> Iterator[Callable[[Answer], str]]:
    with loopback_servers() as start:
        yield start


def test_no_redirect_opener_refuses_a_redirect_and_sends_no_header_onward(
    serve: Callable[[Answer], str],
) -> None:
    reached: list[str | None] = []

    def target(h: BaseHTTPRequestHandler) -> None:
        reached.append(h.headers.get("Authorization"))
        h.send_response(200)
        h.end_headers()

    def origin(h: BaseHTTPRequestHandler) -> None:
        h.send_response(302)
        h.send_header("Location", f"{target_url}{h.path}")
        h.end_headers()

    target_url = serve(target)
    origin_url = serve(origin)
    request = urllib.request.Request(
        f"{origin_url}/v2/", headers={"Authorization": "Bearer t-secret"}
    )
    with pytest.raises(urllib.error.HTTPError) as caught:
        no_redirect_opener().open(request, timeout=5)
    assert caught.value.code == 302
    assert reached == []
