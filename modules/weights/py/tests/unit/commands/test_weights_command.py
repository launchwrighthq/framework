import hashlib
import io
import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
import respx
from launchwright.weights import (
    LockedFile,
    WeightCache,
    WeightSet,
    WeightsLock,
    load_lock,
    main,
    write_lock,
)

Recorded = Callable[[str], Any]

DATA = b"model bytes" * 100
SHA = hashlib.sha256(DATA).hexdigest()
URL = "https://broker.invalid/m?sig=abc"


def run(*argv: str) -> tuple[int, str]:
    out = io.StringIO()
    code = main(list(argv), out=out)
    return code, out.getvalue()


@pytest.fixture
def project(tmp_path: Path) -> Path:
    folder = tmp_path / "model"
    folder.mkdir()
    (folder / "model.bin").write_bytes(DATA)
    code, out = run(
        "--lock",
        str(tmp_path / "weights.lock"),
        "lock",
        str(folder),
        "--name",
        "m",
        "--source",
        "s",
    )
    assert code == 0
    assert out.startswith("locked m 1 files ")
    return tmp_path


def test_lock_writes_the_set(project: Path) -> None:
    files = load_lock(project / "weights.lock").get("m").files
    assert [(f.path, f.size, f.sha256) for f in files] == [("model.bin", len(DATA), SHA)]


def test_fetch_with_a_url_map_then_verify(project: Path) -> None:
    urls = project / "urls.json"
    urls.write_text(json.dumps({SHA: URL}), encoding="utf-8")
    common = ("--root", str(project / "cache"), "--lock", str(project / "weights.lock"))
    with respx.mock() as mock:
        mock.get(URL).respond(200, content=DATA)
        code, out = run(*common, "fetch", "m", "--urls", str(urls))
    assert code == 0, out
    assert "url m model.bin" in out
    assert "abc" not in out

    code, out = run(*common, "verify")
    assert code == 0
    assert out.splitlines() == ["ok m model.bin", "1 files checked, 0 missing or differing"]

    WeightCache(project / "cache").blob(SHA).write_bytes(b"x" * len(DATA))
    code, out = run(*common, "verify", "m")
    assert code == 1
    assert out.splitlines()[0] == "mismatch m model.bin"
    assert not WeightCache(project / "cache").blob(SHA).exists()


def test_fetch_from_the_mirror_of_a_config_file(project: Path) -> None:
    store = project / "store"
    (store / "weights" / "sha256").mkdir(parents=True)
    (store / "weights" / "sha256" / SHA).write_bytes(DATA)
    config = project / "lw.toml"
    config.write_text(
        f'[storage]\ndefault = "local"\n[storage.drivers.local]\nroot = "{store}"\n\n'
        f'[weights]\nroot = "{project / "cache"}"\nlock = "{project / "weights.lock"}"\n'
        "[weights.mirror]\n",
        encoding="utf-8",
    )
    code, out = run("--config", str(config), "fetch")
    assert code == 0, out
    assert "mirror m model.bin" in out


def test_fetch_without_a_source_exits_1(project: Path, capsys: pytest.CaptureFixture[str]) -> None:
    code, _ = run(
        "--root", str(project / "cache"), "--lock", str(project / "weights.lock"), "fetch"
    )
    assert code == 1
    assert "weights.fetch.failed" in capsys.readouterr().err


def test_bad_input_exits_2(project: Path, capsys: pytest.CaptureFixture[str]) -> None:
    code, _ = run("--lock", str(project / "none.lock"), "verify")
    assert code == 2
    assert "weights.lock.missing" in capsys.readouterr().err
    bad = project / "urls.json"
    bad.write_text("[1]", encoding="utf-8")
    code, _ = run(
        "--root", str(project), "--lock", str(project / "weights.lock"), "fetch", "--urls", str(bad)
    )
    assert code == 2
    assert "weights.urls.invalid" in capsys.readouterr().err


FAKE_TOKEN = "hf_fake_token_value_for_tests"
MODEL = b"gated model bytes\n" * 3
CONFIG = b'{"model_type": "gated"}'


@pytest.fixture
def gated(tmp_path: Path) -> tuple[str, ...]:
    files = tuple(
        LockedFile(path, len(data), hashlib.sha256(data).hexdigest())
        for path, data in (("model.bin", MODEL), ("config.json", CONFIG))
    )
    weight_set = WeightSet("gated", "hf:org/gated@0123456789abcdef0123456789abcdef01234567", files)
    write_lock(tmp_path / "weights.lock", WeightsLock({"gated": weight_set}))
    return ("--root", str(tmp_path / "cache"), "--lock", str(tmp_path / "weights.lock"))


def test_fetch_from_a_gated_source_sends_the_token_only_to_huggingface(
    gated: tuple[str, ...],
    recorded: Recorded,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    caplog: pytest.LogCaptureFixture,
) -> None:
    monkeypatch.setenv("HF_TOKEN", FAKE_TOKEN)
    recording = recorded("huggingface/gated-set.json")
    caplog.set_level("DEBUG", logger="launchwright.weights")
    code, out = run(*gated, "fetch", "--from-source", "--source-token-env", "HF_TOKEN")
    assert code == 0, capsys.readouterr().err
    assert "url gated model.bin" in out
    assert "url gated config.json" in out
    sent = {(r.method, r.url.host, r.headers.get("authorization")) for r in recording.requests}
    assert sent == {
        ("HEAD", "huggingface.co", f"Bearer {FAKE_TOKEN}"),
        ("GET", "huggingface.co", f"Bearer {FAKE_TOKEN}"),
        ("GET", "cdn-lfs.hf.co", None),
    }
    shown = out + capsys.readouterr().err + caplog.text
    assert FAKE_TOKEN not in shown
    assert "sig-fake-cdn" not in shown


def test_fetch_with_a_refused_token_exits_1_with_no_token_in_the_output(
    gated: tuple[str, ...],
    recorded: Recorded,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.setenv("HF_TOKEN", FAKE_TOKEN)
    recorded("huggingface/gated-denied.json")
    code, out = run(*gated, "fetch", "--from-source", "--source-token-env", "HF_TOKEN")
    err = capsys.readouterr().err
    assert code == 1
    assert "weights.source.denied" in err
    assert FAKE_TOKEN not in out + err


@pytest.mark.parametrize(
    ("flags", "variable"),
    [
        (("--from-source", "--source-token-env", "LW_TEST_NO_SUCH_TOKEN"), None),
        (("--from-source", "--source-token-env", "HF_TOKEN"), ""),
        (("--source-token-env", "HF_TOKEN"), FAKE_TOKEN),
    ],
    ids=["unset variable", "empty variable", "no --from-source"],
)
def test_a_source_token_without_a_value_or_without_from_source_exits_2(
    gated: tuple[str, ...],
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    flags: tuple[str, ...],
    variable: str | None,
) -> None:
    monkeypatch.delenv("LW_TEST_NO_SUCH_TOKEN", raising=False)
    if variable is not None:
        monkeypatch.setenv("HF_TOKEN", variable)
    code, _ = run(*gated, "fetch", *flags)
    assert code == 2
    err = capsys.readouterr().err
    assert "weights.source.token" in err
    assert FAKE_TOKEN not in err
