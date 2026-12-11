import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import ClassVar

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.lora import LoraSettings, UrlBlobs, url_get, url_put
from launchwright.lora.services.url_blobs import is_public

BODY = b"image bytes"
#: The test server listens on loopback, so these blobs allow a private address.
LOOPBACK = UrlBlobs(allow_private=True)


class Blobs(BaseHTTPRequestHandler):
    """``/ok`` holds one blob, and a PUT there replaces it. ``/moved`` redirects to ``/ok``,
    and ``/big`` sends 1 MiB with no length. Every other path answers 403."""

    held: ClassVar[dict[str, bytes]] = {}
    lengths: ClassVar[list[str | None]] = []
    # ``/slow`` holds its answer until the fixture sets this event at teardown.
    release: ClassVar[threading.Event] = threading.Event()

    def do_GET(self) -> None:
        if self.path == "/slow":
            self.release.wait()
        if self.path == "/moved":
            self.send_response(302)
            self.send_header("Location", "/ok")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if self.path == "/big":
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b"x" * 1024 * 1024)
            return
        if self.path != "/ok":
            self.send_error(403)
            return
        body = self.held.get("ok", BODY)
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_PUT(self) -> None:
        if self.path != "/ok":
            self.send_error(403)
            return
        length = self.headers.get("Content-Length")
        self.lengths.append(length)
        self.held["ok"] = self.rfile.read(int(length or 0))
        self.send_response(200)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def log_message(self, format: str, *args: object) -> None:
        return


@pytest.fixture
def server() -> Iterator[str]:
    Blobs.held, Blobs.lengths, Blobs.release = {}, [], threading.Event()
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), Blobs)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{httpd.server_address[1]}"
    finally:
        Blobs.release.set()
        httpd.shutdown()
        httpd.server_close()
        thread.join()


async def test_gets_the_body_of_a_presigned_url(server: str) -> None:
    assert await LOOPBACK.get(f"{server}/ok") == BODY


async def test_puts_a_file_with_its_length(server: str, tmp_path: Path) -> None:
    path = tmp_path / "lora.safetensors"
    path.write_bytes(b"lora file bytes")
    await LOOPBACK.put(f"{server}/ok", path)
    assert Blobs.held["ok"] == b"lora file bytes"
    assert Blobs.lengths == [str(len(b"lora file bytes"))]


async def test_refuses_an_answer_of_403_with_no_url_in_the_error(server: str) -> None:
    url = f"{server}/expired?X-Signature=secret"
    with pytest.raises(LaunchwrightError, match="GET of a presigned URL failed") as caught:
        await LOOPBACK.get(url)
    assert caught.value.code == "lora.call.transfer"
    assert caught.value.context == {"method": "GET", "status": 403}
    assert "secret" not in str(caught.value)


async def test_refuses_a_url_that_is_not_http(tmp_path: Path) -> None:
    with pytest.raises(LaunchwrightError, match="HTTP or HTTPS") as caught:
        await url_get((tmp_path / "x").as_uri())
    assert caught.value.code == "lora.call.transfer"


async def test_fails_a_transfer_after_the_timeout_of_the_settings(server: str) -> None:
    settings = {"transferTimeoutSeconds": 0.1, "transferAllowPrivate": True}
    blobs = UrlBlobs.of(LoraSettings.model_validate(settings))
    assert blobs.timeout == 0.1
    assert await blobs.get(f"{server}/ok") == BODY
    with pytest.raises(LaunchwrightError) as caught:
        await blobs.get(f"{server}/slow")
    assert caught.value.code == "lora.call.transfer"


async def test_refuses_a_loopback_url_by_default(server: str, tmp_path: Path) -> None:
    path = tmp_path / "lora.safetensors"
    path.write_bytes(b"lora file bytes")
    for call in (url_get(f"{server}/ok"), url_put(f"{server}/ok", path)):
        with pytest.raises(LaunchwrightError) as caught:
            await call
        assert (caught.value.code, caught.value.context["reason"]) == (
            "lora.call.transfer",
            "private_address",
        )
    assert Blobs.held == {}


def test_counts_only_a_global_unicast_address_as_public() -> None:
    private = ["127.0.0.1", "10.1.2.3", "169.254.169.254", "100.64.0.1", "224.0.0.1", "::1"]
    mapped = ["fd00::1", "::ffff:127.0.0.1", "64:ff9b::a9fe:a9fe", "2002:7f00:1::1"]
    assert [ip for ip in [*private, *mapped] if is_public(ip)] == []
    assert is_public("8.8.8.8")
    assert is_public("2606:4700:4700::1111")


async def test_refuses_a_redirect(server: str) -> None:
    with pytest.raises(LaunchwrightError) as caught:
        await LOOPBACK.get(f"{server}/moved")
    assert caught.value.context == {"method": "GET", "reason": "redirect", "status": 302}


async def test_stops_a_body_at_the_cap_of_the_settings(server: str) -> None:
    settings = {"transferMaxBytes": len(BODY) - 1, "transferAllowPrivate": True}
    blobs = UrlBlobs.of(LoraSettings.model_validate(settings))
    for path in ("/ok", "/big"):
        with pytest.raises(LaunchwrightError) as caught:
            await blobs.get(f"{server}{path}")
        assert caught.value.context["reason"] == "too_large", path
    assert await UrlBlobs(max_bytes=len(BODY), allow_private=True).get(f"{server}/ok") == BODY
