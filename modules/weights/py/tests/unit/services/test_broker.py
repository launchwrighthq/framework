"""Broker-signed fetch: the host asks the broker for each URL and checks the Ed25519 signature.

Each test makes its own key pair. respx plays the broker and the store, so no test calls a
service or needs a real key.
"""

import base64
import hashlib
import io
import json
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import httpx
import pytest
import respx
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
from launchwright.kernel import LaunchwrightError
from launchwright.weights import (
    BrokerSettings,
    BrokerSigner,
    LockedFile,
    WeightSet,
    main,
    verify_weight_url,
    weight_url_message,
)

DATA = b"model bytes" * 100
SHA = hashlib.sha256(DATA).hexdigest()
BROKER = "http://broker.test"
ENDPOINT = f"{BROKER}/v1/weights/url"
STORE_URL = f"https://store.test/weights/sha256/{SHA}?X-Signature=presigned-secret"
TOKEN = "lwh_test_token_not_real"
FILE = LockedFile("model.bin", len(DATA), SHA)
SET = WeightSet("m", "s", (FILE,))


def b64(raw: bytes) -> str:
    return base64.b64encode(raw).decode()


class Signer:
    """The broker side of the test: a fresh key pair and signed replies."""

    def __init__(self) -> None:
        self.key = Ed25519PrivateKey.generate()
        self.public = b64(self.key.public_key().public_bytes_raw())

    def reply(self, url: str = STORE_URL, sha256: str = SHA, ttl: int = 3600) -> dict[str, Any]:
        expires_at = int(time.time()) + ttl
        signature = b64(self.key.sign(weight_url_message(sha256, expires_at, url)))
        return {
            "url": url,
            "expires_in": ttl,
            "sha256": sha256,
            "expires_at": expires_at,
            "signature": signature,
        }


@pytest.fixture
def broker() -> Signer:
    return Signer()


@pytest.fixture
def mock() -> Iterator[respx.MockRouter]:
    with respx.mock(assert_all_called=False) as router:
        yield router


def signer_for(broker: Signer, *keys: str) -> BrokerSigner:
    return BrokerSigner(BROKER, TOKEN, list(keys) or [broker.public])


def test_a_signed_reply_gives_its_url_and_sends_the_token(
    broker: Signer, mock: respx.MockRouter
) -> None:
    route = mock.post(ENDPOINT).respond(200, json=broker.reply())
    assert signer_for(broker)(SET, FILE) == STORE_URL
    request = route.calls.last.request
    assert request.headers["authorization"] == f"Bearer {TOKEN}"
    assert json.loads(request.content) == {"sha256": SHA}


def test_a_rotated_key_list_accepts_the_new_key(broker: Signer, mock: respx.MockRouter) -> None:
    old = Signer()
    mock.post(ENDPOINT).respond(200, json=broker.reply())
    assert signer_for(broker, old.public, broker.public)(SET, FILE) == STORE_URL


@pytest.mark.parametrize(
    ("change", "code"),
    [
        (lambda r: {**r, "url": r["url"] + "&evil=1"}, "weights.broker.signature"),
        (lambda r: {**r, "expires_at": r["expires_at"] + 1}, "weights.broker.signature"),
        (lambda r: {k: v for k, v in r.items() if k != "signature"}, "weights.broker.signature"),
        (lambda r: {**r, "signature": "not base64!"}, "weights.broker.signature"),
        (lambda r: {"expires_in": 3600}, "weights.broker.reply"),
    ],
    ids=["changed url", "changed expiry", "unsigned", "garbled", "no url"],
)
def test_a_reply_that_fails_a_check_raises(
    broker: Signer, mock: respx.MockRouter, change: Any, code: str
) -> None:
    mock.post(ENDPOINT).respond(200, json=change(broker.reply()))
    with pytest.raises(LaunchwrightError) as info:
        signer_for(broker)(SET, FILE)
    assert info.value.code == code
    assert "presigned-secret" not in str(info.value)
    assert TOKEN not in str(info.value)


def test_a_reply_for_another_blob_or_another_key_is_refused(
    broker: Signer, mock: respx.MockRouter
) -> None:
    mock.post(ENDPOINT).respond(200, json=broker.reply(sha256="0" * 64))
    with pytest.raises(LaunchwrightError, match="no broker public key verifies"):
        signer_for(broker)(SET, FILE)
    stranger = Signer()
    mock.post(ENDPOINT).respond(200, json=stranger.reply())
    with pytest.raises(LaunchwrightError, match="no broker public key verifies"):
        signer_for(broker)(SET, FILE)


def test_an_expired_reply_is_refused(broker: Signer) -> None:
    reply = broker.reply(ttl=-5)
    key = Ed25519PublicKey.from_public_bytes(base64.b64decode(broker.public))
    with pytest.raises(LaunchwrightError) as info:
        verify_weight_url([key], SHA, reply, now=time.time())
    assert info.value.code == "weights.broker.expired"


def test_a_404_or_a_down_broker_falls_back_and_a_refused_token_raises(
    broker: Signer, mock: respx.MockRouter
) -> None:
    signer = signer_for(broker)
    mock.post(ENDPOINT).respond(404, json={"error": "gpu.broker.weight"})
    assert signer(SET, FILE) is None
    mock.post(ENDPOINT).respond(503)
    assert signer(SET, FILE) is None
    mock.post(ENDPOINT).mock(side_effect=httpx.ConnectError("refused"))
    assert signer(SET, FILE) is None
    mock.post(ENDPOINT).respond(401)
    with pytest.raises(LaunchwrightError) as info:
        signer(SET, FILE)
    assert info.value.code == "weights.broker.denied"


def test_the_signature_matches_the_vector_of_the_gpu_broker() -> None:
    public = Ed25519PublicKey.from_public_bytes(
        base64.b64decode("A6EHv/POEL4dcN0Y50vAmWfk1jCbpQ1fHdyGZBJVMbg=")
    )
    url = "https://store.test/weights/sha256/" + "ab" * 32 + "?X-Sig=1"
    signature = (
        "SD/y0gIpwnyt6KAs0h66yJayx8KJNR13wNPBgzS9Ghg4FDpBFjqCNIRgTGy6NQsuSmUfp3NxRZt3EbQBYLykBQ=="
    )
    reply = {"url": url, "expires_at": 1_900_000_000, "signature": signature}
    assert verify_weight_url([public], "ab" * 32, reply, now=1_800_000_000).url == url


def test_settings_refuse_a_bad_public_key() -> None:
    with pytest.raises(ValueError, match="has 3 bytes"):
        BrokerSettings.model_validate({"url": BROKER, "publicKeys": [b64(b"abc")]})


# The command.


@pytest.fixture
def project(tmp_path: Path) -> Path:
    folder = tmp_path / "model"
    folder.mkdir()
    (folder / "model.bin").write_bytes(DATA)
    assert (
        run(
            "--lock",
            str(tmp_path / "weights.lock"),
            "lock",
            str(folder),
            "--name",
            "m",
            "--source",
            "s",
        )[0]
        == 0
    )
    (tmp_path / "token").write_text(f"{TOKEN}\n", encoding="utf-8")
    return tmp_path


def run(*argv: str) -> tuple[int, str]:
    out = io.StringIO()
    return main(list(argv), out=out), out.getvalue()


def test_fetch_with_the_broker_flags_then_from_the_config(
    project: Path, broker: Signer, mock: respx.MockRouter
) -> None:
    mock.post(ENDPOINT).respond(200, json=broker.reply())
    mock.get(STORE_URL).respond(200, content=DATA)
    mock.post(f"{BROKER}/v1/weights/upload").respond(409, json={"error": "stored"})
    common = ("--root", str(project / "cache"), "--lock", str(project / "weights.lock"))
    flags = ("--broker", BROKER, "--broker-key", broker.public)
    code, out = run(*common, "fetch", *flags, "--broker-token-file", str(project / "token"))
    assert code == 0, out
    assert "url m model.bin" in out
    assert "presigned-secret" not in out
    assert TOKEN not in out

    config = project / "lw.toml"
    config.write_text(
        f'[weights]\nroot = "{project / "cache2"}"\nlock = "{project / "weights.lock"}"\n'
        f'[weights.broker]\nurl = "{BROKER}"\npublicKeys = ["{broker.public}"]\n',
        encoding="utf-8",
    )
    code, out = run(
        "--config", str(config), "fetch", "--broker", "--broker-token-file", str(project / "token")
    )
    assert code == 0, out
    assert "url m model.bin" in out


def test_fetch_writes_back_a_blob_that_the_store_lacks_unless_the_config_says_no(
    project: Path, broker: Signer, mock: respx.MockRouter
) -> None:
    mock.post(ENDPOINT).respond(404, json={"error": "gpu.broker.weight"})
    source = "https://source.test/model.bin?sig=source-secret"
    mock.get(source).respond(200, content=DATA)
    urls = project / "urls.json"
    urls.write_text(json.dumps({SHA: source}), encoding="utf-8")
    put_url = "https://store.test/weights/staging/h1/blob?X-Signature=put-secret"
    grant = {"sha256": SHA, "expires_in": 3600, "url": put_url}
    upload = mock.post(f"{BROKER}/v1/weights/upload").respond(200, json=grant)
    put = mock.put(put_url).respond(200)
    mock.post(f"{BROKER}/v1/weights/commit").respond(200, json={"sha256": SHA, "stored": True})
    common = ("--root", str(project / "cache"), "--lock", str(project / "weights.lock"))
    flags = ("--broker", BROKER, "--broker-key", broker.public, "--urls", str(urls))
    code, out = run(*common, "fetch", *flags, "--broker-token-file", str(project / "token"))
    assert code == 0, out
    assert "url m model.bin written back" in out
    assert put.calls.last.request.content == DATA
    assert "secret" not in out

    config = project / "lw.toml"
    config.write_text(
        f'[weights]\nroot = "{project / "cache2"}"\nlock = "{project / "weights.lock"}"\n'
        f'[weights.broker]\nurl = "{BROKER}"\npublicKeys = ["{broker.public}"]\n'
        "writeBack = false\n",
        encoding="utf-8",
    )
    token = ("--broker-token-file", str(project / "token"))
    code, out = run("--config", str(config), "fetch", "--broker", "--urls", str(urls), *token)
    assert code == 0, out
    assert "url m model.bin\n" in out
    assert upload.call_count == 1


def test_fetch_never_writes_back_a_blob_that_the_broker_signed(
    project: Path, broker: Signer, mock: respx.MockRouter
) -> None:
    mock.post(ENDPOINT).respond(200, json=broker.reply())
    mock.get(STORE_URL).respond(200, content=DATA)
    upload = mock.post(f"{BROKER}/v1/weights/upload").respond(409, json={"error": "stored"})
    common = ("--root", str(project / "cache"), "--lock", str(project / "weights.lock"))
    flags = ("--broker", BROKER, "--broker-key", broker.public)
    code, out = run(*common, "fetch", *flags, "--broker-token-file", str(project / "token"))
    assert code == 0, out
    assert "url m model.bin\n" in out
    assert not upload.called


def test_fetch_refuses_a_url_that_another_key_signed(
    project: Path, broker: Signer, mock: respx.MockRouter, capsys: pytest.CaptureFixture[str]
) -> None:
    stranger = Signer()
    mock.post(ENDPOINT).respond(200, json=stranger.reply())
    store = mock.get(STORE_URL).respond(200, content=DATA)
    code, _ = run(
        "--root",
        str(project / "cache"),
        "--lock",
        str(project / "weights.lock"),
        "fetch",
        "--broker",
        BROKER,
        "--broker-key",
        broker.public,
        "--broker-token-file",
        str(project / "token"),
    )
    assert code == 1
    assert "weights.broker.signature" in capsys.readouterr().err
    assert not store.called


def test_fetch_with_the_broker_names_each_missing_input(
    project: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    common = ("--root", str(project / "cache"), "--lock", str(project / "weights.lock"), "fetch")
    assert run(*common, "--broker")[0] == 2
    assert "weights.broker.url" in capsys.readouterr().err
    assert run(*common, "--broker", BROKER, "--broker-key", b64(bytes(32)))[0] == 2
    assert "weights.broker.token" in capsys.readouterr().err
    token = ("--broker-token-file", str(project / "token"))
    assert run(*common, "--broker", BROKER, *token)[0] == 2
    assert "weights.broker.key" in capsys.readouterr().err
