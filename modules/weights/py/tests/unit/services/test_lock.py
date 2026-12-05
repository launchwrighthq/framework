import hashlib
from pathlib import Path

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.weights import (
    LockedFile,
    WeightSet,
    WeightsLock,
    dump_lock,
    load_lock,
    lock,
    lock_folder,
    parse_lock,
    strip_meta,
    with_meta,
)

A = b"alpha weights"
B = b"beta"
SHA_A = hashlib.sha256(A).hexdigest()
SHA_B = hashlib.sha256(B).hexdigest()

LOCK = f"""
version = 1

[[set]]
name = "whisper"
source = "hf:org/whisper@0123456789abcdef0123456789abcdef01234567"
files = [
  {{ path = "sub/model.bin", size = {len(A)}, sha256 = "{SHA_A}" }},
  {{ path = "config.json", size = {len(B)}, sha256 = "{SHA_B}" }},
]

[[set]]
name = "tiny"
source = "https://example.invalid/tiny.bin"
files = [{{ path = "tiny.bin", size = {len(B)}, sha256 = "{SHA_B}" }}]
"""


def problems(text: str) -> list[str]:
    with pytest.raises(LaunchwrightError) as info:
        parse_lock(text)
    assert info.value.code == "weights.lock.invalid"
    found: list[str] = info.value.context["problems"]
    return found


def test_parse_reads_sets_with_files_sorted_by_path() -> None:
    parsed = parse_lock(LOCK)
    whisper = parsed.get("whisper")
    assert [f.path for f in whisper.files] == ["config.json", "sub/model.bin"]
    assert whisper.size == len(A) + len(B)
    assert [s.name for s in parsed.select()] == ["tiny", "whisper"]


def test_dump_round_trips_and_keeps_the_digest() -> None:
    parsed = parse_lock(LOCK)
    again = parse_lock(dump_lock(parsed))
    assert again == parsed
    assert again.get("whisper").digest == parsed.get("whisper").digest
    assert dump_lock(again) == dump_lock(parsed)


def test_dump_escapes_strings() -> None:
    odd = WeightSet("odd", 'url "quoted" \\ back', (LockedFile("a b.bin", 1, SHA_A),))
    assert parse_lock(dump_lock(WeightsLock({"odd": odd}))).get("odd") == odd


def test_digest_changes_with_one_file_only_in_its_own_set() -> None:
    parsed = parse_lock(LOCK)
    changed = parse_lock(LOCK.replace(f'"config.json", size = {len(B)}', '"config.json", size = 5'))
    assert changed.get("whisper").digest != parsed.get("whisper").digest
    assert changed.get("tiny").digest == parsed.get("tiny").digest


def test_unknown_set_raises() -> None:
    with pytest.raises(LaunchwrightError) as info:
        parse_lock(LOCK).get("nope")
    assert info.value.code == "weights.set.unknown"


@pytest.mark.parametrize(
    ("path", "fragment"),
    [
        ("../escape.bin", "'..'"),
        ("/abs.bin", "relative POSIX"),
        ("a//b.bin", "empty"),
        ("a\\\\b.bin", "relative POSIX"),
    ],
)
def test_parse_refuses_a_path_outside_the_set(path: str, fragment: str) -> None:
    entry = f'{{ path = "{path}", size = 1, sha256 = "{SHA_A}" }}'
    text = f'[[set]]\nname = "x"\nsource = "s"\nfiles = [{entry}]\n'
    assert any(fragment in p for p in problems(text))


def test_parse_lists_every_problem() -> None:
    text = f"""
version = 2
extra = 1

[[set]]
name = "Bad Name"
source = ""
files = []

[[set]]
name = "dup"
source = "s"
files = [
  {{ path = "a", size = -1, sha256 = "ABC" }},
  {{ path = "b", size = 1, sha256 = "{SHA_A}", git = "x" }},
  {{ path = "c", size = 1, sha256 = "{SHA_A}" }},
  {{ path = "c", size = 1, sha256 = "{SHA_A}" }},
]

[[set]]
name = "twice"
source = "s"
files = [{{ path = "a", size = 1, sha256 = "{SHA_A}" }}]

[[set]]
name = "twice"
source = "s"
files = [{{ path = "a", size = 1, sha256 = "{SHA_A}" }}]
"""
    found = problems(text)
    expected = [
        "lock: unknown key 'extra'",
        "lock: version must be 1",
        "set 1: name must be",
        "set 1: source must be",
        "set 1: files must be",
        "set dup file 1: size must be",
        "set dup file 1: sha256 must be",
        "set dup file 2: unknown key 'git'",
        "set dup: path 'c' appears twice",
        "set twice: the name appears twice",
    ]
    for fragment in expected:
        assert any(p.startswith(fragment) for p in found), (fragment, found)


def test_parse_refuses_bad_toml() -> None:
    with pytest.raises(LaunchwrightError) as info:
        parse_lock("[[set]\n")
    assert info.value.code == "weights.lock.invalid"


def test_load_lock_names_a_missing_file(tmp_path: Path) -> None:
    with pytest.raises(LaunchwrightError) as info:
        load_lock(tmp_path / "weights.lock")
    assert info.value.code == "weights.lock.missing"


def test_lock_folder_hashes_files_and_skips_dot_paths(tmp_path: Path) -> None:
    folder = tmp_path / "model"
    (folder / "sub").mkdir(parents=True)
    (folder / "sub" / "model.bin").write_bytes(A)
    (folder / "config.json").write_bytes(B)
    (folder / ".cache").mkdir()
    (folder / ".cache" / "x").write_bytes(b"skip")
    (folder / ".gitattributes").write_bytes(b"skip")
    (tmp_path / "linked.bin").write_bytes(B)
    (folder / "link.bin").symlink_to(tmp_path / "linked.bin")

    found = lock_folder(folder, name="whisper", source="hf:org/whisper@1")
    assert [(f.path, f.size, f.sha256) for f in found.files] == [
        ("config.json", len(B), SHA_B),
        ("link.bin", len(B), SHA_B),
        ("sub/model.bin", len(A), SHA_A),
    ]


def test_lock_folder_refuses_an_empty_folder_and_a_bad_name(tmp_path: Path) -> None:
    with pytest.raises(LaunchwrightError) as empty:
        lock_folder(tmp_path, name="x", source="s")
    assert empty.value.code == "weights.lock.invalid"
    (tmp_path / "f").write_bytes(A)
    with pytest.raises(LaunchwrightError) as bad:
        lock_folder(tmp_path, name="Bad", source="s")
    assert bad.value.code == "weights.lock.invalid"
    with pytest.raises(LaunchwrightError) as missing:
        lock_folder(tmp_path / "none", name="x", source="s")
    assert missing.value.code == "weights.lock.folder"


def test_lock_command_adds_and_replaces_a_set(tmp_path: Path) -> None:
    lock_path = tmp_path / "weights.lock"
    lock_path.write_text(LOCK, encoding="utf-8")
    folder = tmp_path / "tiny"
    folder.mkdir()
    (folder / "tiny.bin").write_bytes(A)

    added = lock(lock_path, folder, name="tiny", source="https://example.invalid/v2")
    parsed = load_lock(lock_path)
    assert parsed.get("tiny") == added
    assert parsed.get("tiny").files == (LockedFile("tiny.bin", len(A), SHA_A),)
    assert parsed.get("whisper") == parse_lock(LOCK).get("whisper")

    fresh = tmp_path / "new" / "weights.lock"
    lock(fresh, folder, name="other", source="s")
    assert list(load_lock(fresh).sets) == ["other"]
    assert not list(fresh.parent.glob(".*.tmp"))


META_LOCK = LOCK.replace(
    'name = "whisper"\n',
    'name = "whisper"\n'
    'meta = { services = ["gpu.chat", "gpu.stt"], role = "pick", gated = true, n = 2 }\n',
)


def test_parse_reads_meta_and_keeps_the_digest_of_the_set_without_it() -> None:
    whisper = parse_lock(META_LOCK).get("whisper")
    assert whisper.meta == {
        "services": ("gpu.chat", "gpu.stt"),
        "role": "pick",
        "gated": True,
        "n": 2,
    }
    assert whisper.digest == parse_lock(LOCK).get("whisper").digest
    assert parse_lock(LOCK).get("whisper").meta == {}


def test_dump_writes_meta_with_sorted_keys_and_round_trips() -> None:
    parsed = parse_lock(META_LOCK)
    text = dump_lock(parsed)
    meta_line = 'meta = { gated = true, n = 2, role = "pick", services = ["gpu.chat", "gpu.stt"] }'
    assert meta_line in text.splitlines()
    assert parse_lock(text) == parsed
    assert "meta" not in dump_lock(parse_lock(LOCK))


@pytest.mark.parametrize(
    ("meta", "fragment"),
    [
        ("{ extra = { a = 1 } }", "set whisper: meta key 'extra'"),
        ("{ ratio = 0.5 }", "set whisper: meta key 'ratio'"),
        ("{ items = [{ a = 1 }] }", "set whisper: meta key 'items'"),
        ('"flat"', "set whisper: meta must be a table"),
    ],
    ids=["table value", "float value", "array of tables", "not a table"],
)
def test_parse_refuses_a_meta_value_that_is_not_a_scalar_or_a_list_of_scalars(
    meta: str, fragment: str
) -> None:
    text = LOCK.replace('name = "whisper"\n', f'name = "whisper"\nmeta = {meta}\n')
    assert any(p.startswith(fragment) for p in problems(text)), problems(text)


def test_lock_command_keeps_the_meta_of_an_existing_set(tmp_path: Path) -> None:
    lock_path = tmp_path / "weights.lock"
    lock_path.write_text(META_LOCK, encoding="utf-8")
    folder = tmp_path / "whisper"
    folder.mkdir()
    (folder / "model.bin").write_bytes(A)

    relocked = lock(lock_path, folder, name="whisper", source="hf:org/whisper@1")
    assert relocked.meta == parse_lock(META_LOCK).get("whisper").meta
    assert load_lock(lock_path).get("whisper").meta == relocked.meta


def test_strip_meta_drops_every_meta_and_keeps_each_digest() -> None:
    parsed = parse_lock(META_LOCK)
    stripped = strip_meta(parsed)
    assert [found.meta for found in stripped.sets.values()] == [{}, {}]
    assert {n: s.digest for n, s in stripped.sets.items()} == {
        n: s.digest for n, s in parsed.sets.items()
    }
    assert "meta" not in dump_lock(stripped)
    assert dump_lock(stripped) == dump_lock(parse_lock(LOCK))
    assert parsed.get("whisper").meta["role"] == "pick"


def test_with_meta_copies_the_meta_of_the_set_of_the_same_name() -> None:
    source = parse_lock(META_LOCK)
    joined = with_meta(strip_meta(source), source)
    assert joined.get("whisper").meta == source.get("whisper").meta
    assert joined.get("tiny").meta == {}
    assert dump_lock(joined) == dump_lock(source)
    # A set that the source lacks keeps its own meta.
    only_whisper = WeightsLock({"whisper": source.get("whisper")})
    assert with_meta(strip_meta(source), only_whisper).get("tiny").meta == {}


def test_with_meta_refuses_another_digest_and_an_unknown_set() -> None:
    source = parse_lock(META_LOCK)
    edited = parse_lock(LOCK.replace(SHA_A, SHA_B))
    with pytest.raises(LaunchwrightError) as info:
        with_meta(edited, source)
    assert info.value.code == "weights.lock.meta_mismatch"
    assert info.value.context == {"unknown": [], "changed": ["whisper"]}
    smaller = WeightsLock({"tiny": source.get("tiny")})
    with pytest.raises(LaunchwrightError) as info:
        with_meta(smaller, source)
    assert info.value.code == "weights.lock.meta_mismatch"
    assert info.value.context == {"unknown": ["whisper"], "changed": []}
