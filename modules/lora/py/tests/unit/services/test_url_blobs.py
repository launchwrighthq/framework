import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import ClassVar

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.lora import LoraSettings, UrlBlobs, url_get, url_put

BODY = b"image bytes"


class Blobs(BaseHTTPRequestHandler):
    """``/ok`` holds one blob, and a PUT there replaces it. Every other path answers 403."""

    held: ClassVar[dict[str, bytes]] = {}
    lengths: ClassVar[list[str | None]] = []
    # ``/slow`` holds its answer until the fixture sets this event at teardown.
    release: ClassVar[threading.Event] = threading.Event()

    def do_GET(self) -> None:
        if self.path == "/slow":
            self.release.wait()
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
    assert await url_get(f"{server}/ok") == BODY


async def test_puts_a_file_with_its_length(server: str, tmp_path: Path) -> None:
    path = tmp_path / "lora.safetensors"
    path.write_bytes(b"lora file bytes")
    await url_put(f"{server}/ok", path)
    assert Blobs.held["ok"] == b"lora file bytes"
    assert Blobs.lengths == [str(len(b"lora file bytes"))]


async def test_refuses_an_answer_of_403_with_no_url_in_the_error(server: str) -> None:
    url = f"{server}/expired?X-Signature=secret"
    with pytest.raises(LaunchwrightError, match="GET of a presigned URL failed") as caught:
        await url_get(url)
    assert caught.value.code == "lora.call.transfer"
    assert caught.value.context == {"method": "GET", "status": 403}
    assert "secret" not in str(caught.value)


async def test_refuses_a_url_that_is_not_http(tmp_path: Path) -> None:
    with pytest.raises(LaunchwrightError, match="HTTP or HTTPS") as caught:
        await url_get((tmp_path / "x").as_uri())
    assert caught.value.code == "lora.call.transfer"


async def test_fails_a_transfer_after_the_timeout_of_the_settings(server: str) -> None:
    blobs = UrlBlobs.of(LoraSettings.model_validate({"transferTimeoutSeconds": 0.1}))
    assert blobs.timeout == 0.1
    assert await blobs.get(f"{server}/ok") == BODY
    with pytest.raises(LaunchwrightError) as caught:
        await blobs.get(f"{server}/slow")
    assert caught.value.code == "lora.call.transfer"
