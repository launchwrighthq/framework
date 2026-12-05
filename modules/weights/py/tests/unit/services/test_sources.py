"""The URL sources of a fetch: their order, the lock source and which blob goes back."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.weights import LockedFile, WeightSet
from launchwright.weights.services.sources import Sources, source_url, token_source

Recorded = Callable[[str], Any]

FILE = LockedFile("sub dir/model.bin", 10, "a" * 64)
REVISION = "edaa852ec7e145841d8ffdb056a99866b5f0a478"


@pytest.mark.parametrize(
    ("source", "url"),
    [
        (
            f"hf:Systran/faster-whisper-large-v3@{REVISION}",
            "https://huggingface.co/Systran/faster-whisper-large-v3/resolve/"
            f"{REVISION}/sub%20dir/model.bin",
        ),
        ("https://models.test/m/", "https://models.test/m/sub%20dir/model.bin"),
        ("s3://bucket/m", None),
        ("hf:no-revision", None),
    ],
    ids=["hugging face", "https base", "other scheme", "hf without a revision"],
)
def test_gives_the_url_of_a_file_at_its_lock_source(source: str, url: str | None) -> None:
    assert source_url(WeightSet("m", source, (FILE,)), FILE) == url


def test_asks_each_source_in_order_and_writes_back_only_a_later_one() -> None:
    weight_set = WeightSet("m", "s", (FILE,))
    store: dict[str, str] = {}
    sources = Sources(
        [lambda _s, f: store.get(f.sha256), lambda _s, _f: "https://source.test/m"],
        store_first=True,
    )
    sent: list[str] = []

    def upload(file: LockedFile, blob: Path) -> bool:
        sent.append(file.sha256)
        return True

    write_back = sources.write_back(upload)
    assert sources(weight_set, FILE) == "https://source.test/m"
    assert write_back(FILE, Path("blob")) is True
    store[FILE.sha256] = "https://store.test/m"
    assert sources(weight_set, FILE) == "https://store.test/m"
    assert write_back(FILE, Path("blob")) is False
    assert sent == [FILE.sha256]


FAKE_TOKEN = "hf_fake_token_value_for_tests"
GATED_REV = "0123456789abcdef0123456789abcdef01234567"
GATED = WeightSet(
    "gated",
    f"hf:org/gated@{GATED_REV}",
    (LockedFile("config.json", 23, "2" * 64), LockedFile("model.bin", 54, "8" * 64)),
)


def test_token_source_gives_the_cdn_location_and_sends_the_token_only_to_huggingface(
    recorded: Recorded,
) -> None:
    recording = recorded("huggingface/gated-set.json")
    url = token_source(FAKE_TOKEN)(GATED, GATED.files[1])
    assert url is not None
    assert url.startswith("https://cdn-lfs.hf.co/repos/")
    assert [(r.method, r.url.host, r.headers.get("authorization")) for r in recording.requests] == [
        ("HEAD", "huggingface.co", f"Bearer {FAKE_TOKEN}")
    ]


def test_token_source_follows_a_relative_redirect_on_huggingface(recorded: Recorded) -> None:
    recording = recorded("huggingface/gated-set.json")
    url = token_source(FAKE_TOKEN)(GATED, GATED.files[0])
    assert url == (
        f"https://huggingface.co/api/resolve-cache/models/org/gated/{GATED_REV}/config.json"
        "?etag=e-fake"
    )
    assert [r.headers.get("authorization") for r in recording.requests] == [
        f"Bearer {FAKE_TOKEN}",
        f"Bearer {FAKE_TOKEN}",
    ]


def test_token_source_raises_denied_with_no_token_in_the_error(recorded: Recorded) -> None:
    recorded("huggingface/gated-denied.json")
    with pytest.raises(LaunchwrightError) as info:
        token_source(FAKE_TOKEN)(GATED, GATED.files[1])
    assert info.value.code == "weights.source.denied"
    assert info.value.context == {"set": "gated", "path": "model.bin", "status": 403}
    assert FAKE_TOKEN not in str(info.value)


def test_token_source_gives_the_plain_url_of_an_https_set_with_no_request(
    recorded: Recorded,
) -> None:
    recording = recorded("huggingface/gated-denied.json")
    plain = WeightSet("plain", "https://models.test/m/", (FILE,))
    assert token_source(FAKE_TOKEN)(plain, FILE) == "https://models.test/m/sub%20dir/model.bin"
    assert recording.requests == []
