from typing import Any

import pytest
from launchwright.config import ConfigRegistry, config_key, family_key, with_code_keys
from launchwright.config.services.reader import parse_config_document
from launchwright.kernel import LaunchwrightError

SHARE = config_key(
    "proxy.share.{provider}",
    {"type": "integer", "minimum": 0, "maximum": 100},
    "Percent of leases that go to one provider",
    default=0,
)
LIMIT = config_key(
    "quota.daily_exports",
    {"type": "integer", "minimum": 0},
    "Most exports per day",
    default=10,
    scopes=("account", "group"),
)


def test_finds_the_family_of_a_member_key() -> None:
    registry = ConfigRegistry([SHARE, LIMIT])
    assert registry.entry("proxy.share.webshare") is SHARE
    assert registry.entry("quota.daily_exports") is LIMIT
    assert registry.find("proxy.share") is None
    assert registry.find("proxy.share.a.b") is None


def test_builds_a_member_key_from_its_parts() -> None:
    assert family_key("proxy.share.{provider}", provider="iproyal") == "proxy.share.iproyal"
    pattern = "quota.hard.{format}.{quota}"
    assert family_key(pattern, format="xlsx", quota="rows") == "quota.hard.xlsx.rows"


@pytest.mark.parametrize("parts", [{}, {"provider": "Web Share"}, {"other": "x"}])
def test_refuses_a_member_key_without_a_valid_part(parts: dict[str, str]) -> None:
    with pytest.raises(LaunchwrightError) as info:
        family_key("proxy.share.{provider}", **parts)
    assert info.value.code == "config.family.part"


def test_gives_the_scopes_of_a_declared_key() -> None:
    assert [LIMIT.takes(s) for s in ("account", "group", "global", "machine", "tenant")] == [
        True,
        True,
        True,
        True,
        False,
    ]
    assert LIMIT.scope == "global"


def test_refuses_a_key_twice_in_one_registry() -> None:
    with pytest.raises(LaunchwrightError) as info:
        ConfigRegistry([SHARE, SHARE])
    assert info.value.code == "config.registry.duplicate"


@pytest.mark.parametrize(
    ("key", "schema", "summary", "default", "scopes", "code"),
    [
        ("Bad.key", {"type": "integer"}, "s", 1, (), "config.registry.key"),
        ("solo", {"type": "integer"}, "s", 1, (), "config.registry.key"),
        ("a.{Part}", {"type": "integer"}, "s", 1, (), "config.registry.key"),
        ("a.b", {"type": "integer"}, " ", 1, (), "config.registry.summary"),
        ("a.b", {"type": "integer"}, "s", "x", (), "config.registry.default"),
        ("a.b", {"type": "nope"}, "s", 1, (), "config.registry.type"),
        ("a.b", {"type": "integer"}, "s", 1, ("machine",), "config.registry.scope"),
        ("a.b", {"type": "integer"}, "s", 1, ("Account",), "config.registry.scope"),
    ],
)
def test_refuses_a_bad_key_declaration(
    key: str,
    schema: dict[str, str],
    summary: str,
    default: object,
    scopes: tuple[str, ...],
    code: str,
) -> None:
    with pytest.raises(LaunchwrightError) as info:
        config_key(key, schema, summary, default=default, scopes=scopes)
    assert info.value.code == code


INTEGER = {"type": "integer", "minimum": 0}
RANGE = {"type": "string", "pattern": "^[0-9]+-[0-9]+$"}


def low_not_above_high(value: Any) -> None:
    low, high = (int(part) for part in str(value).split("-"))
    if low > high:
        raise ValueError(f"the low end {low} is above the high end {high}")


def test_reads_a_prefix_family_segment() -> None:
    entry = config_key(
        "recipe.auto_activate_{channel}", {"type": "boolean"}, "Auto", default=False
    )
    registry = ConfigRegistry([entry])
    assert entry.family
    assert registry.entry("recipe.auto_activate_email") is entry
    assert registry.find("recipe.email") is None
    assert family_key(entry.key, channel="slack") == "recipe.auto_activate_slack"


@pytest.mark.parametrize("key", ["recipe.{channel}_auto", "recipe.auto{channel}", "auto_{p}.x"])
def test_refuses_a_family_segment_outside_the_grammar(key: str) -> None:
    with pytest.raises(LaunchwrightError) as info:
        config_key(key, INTEGER, "A number", default=0)
    assert info.value.code == "config.registry.key"


def test_restricts_a_family_part_to_its_values() -> None:
    entry = config_key(
        "proxy.share.{provider}",
        INTEGER,
        "Share of one provider",
        default=0,
        parts={"provider": ("webshare", "iproyal")},
    )
    registry = ConfigRegistry([entry])
    assert entry.parts == {"provider": ("iproyal", "webshare")}
    assert registry.entry("proxy.share.webshare") is entry
    with pytest.raises(LaunchwrightError) as info:
        registry.entry("proxy.share.bogus")
    assert info.value.code == "config.key.unknown"


@pytest.mark.parametrize("parts", [{"other": ["a"]}, {"provider": []}, {"provider": ["Bad"]}])
def test_refuses_parts_that_do_not_fit_the_key(parts: dict[str, list[str]]) -> None:
    with pytest.raises(LaunchwrightError) as info:
        config_key("proxy.share.{provider}", INTEGER, "Share", default=0, parts=parts)
    assert info.value.code == "config.registry.parts"


def test_reads_the_parts_of_a_document_entry() -> None:
    raw = {
        "key": "retry.limit.{kind}",
        "module": "retry",
        "scope": "global",
        "schema": INTEGER,
        "default": 3,
        "summary": "Retries",
        "parts": {"kind": ["scan", "export"]},
    }
    entry = parse_config_document({"version": 1, "entries": [raw]})["retry.limit.{kind}"]
    registry = ConfigRegistry([entry])
    assert registry.find("retry.limit.export") is entry
    assert registry.find("retry.limit.upload") is None


def test_the_code_check_refuses_a_value_that_json_schema_accepts() -> None:
    entry = config_key("worker.batch_rows", RANGE, "Rows", default="5-20", check=low_not_above_high)
    assert entry.check("5-20") is None
    assert entry.check("20-5") == "the low end 20 is above the high end 5"
    assert entry.check("x") is not None


def test_a_default_that_fails_the_code_check_is_refused() -> None:
    with pytest.raises(LaunchwrightError) as info:
        config_key("worker.batch_rows", RANGE, "Rows", default="9-1", check=low_not_above_high)
    assert info.value.code == "config.registry.default"


def test_the_fallback_gives_the_value_of_the_member_key() -> None:
    entry = config_key(
        "quota.hard.{format}",
        {"type": ["integer", "null"]},
        "Hard limit",
        default=None,
        fallback=lambda key: {"quota.hard.xlsx": 40}.get(key, 10),
    )
    assert entry.default_for("quota.hard.xlsx") == 40
    assert entry.default_for("quota.hard.pdf") == 10
    assert config_key("a.b", INTEGER, "A", default=3).default_for("a.b") == 3


def test_a_fallback_value_that_fails_the_schema_raises() -> None:
    entry = config_key("a.b", INTEGER, "A", default=3, fallback=lambda _key: -1)
    with pytest.raises(LaunchwrightError) as info:
        entry.default_for("a.b")
    assert info.value.code == "config.fallback.invalid"


SHARE_ROW: dict[str, Any] = {
    "key": "proxy.share.{provider}",
    "module": "proxy",
    "scope": "global",
    "schema": {"type": "integer", "minimum": 0, "maximum": 100},
    "default": 0,
    "summary": "Percent of leases that go to one provider",
}


def odd_refused(value: int) -> None:
    if value % 2:
        raise ValueError("an even share")


def test_a_code_key_in_the_document_keeps_its_fallback_check_and_parts() -> None:
    code = config_key(
        "proxy.share.{provider}",
        SHARE_ROW["schema"],
        SHARE_ROW["summary"],
        default=0,
        fallback=lambda key: 40,
        check=odd_refused,
        parts={"provider": ("webshare",)},
    )
    registry = with_code_keys(parse_config_document({"entries": [SHARE_ROW]}), [code])
    entry = registry.entry("proxy.share.webshare")
    assert entry.default_for("proxy.share.webshare") == 40
    assert entry.check(3) == "an even share"
    assert entry.summary == SHARE_ROW["summary"]
    with pytest.raises(LaunchwrightError) as info:
        registry.entry("proxy.share.iproyal")
    assert info.value.code == "config.key.unknown"


def test_a_code_key_without_parts_keeps_the_parts_of_the_document() -> None:
    row = {**SHARE_ROW, "parts": {"provider": ["iproyal"]}}
    code = config_key("proxy.share.{provider}", SHARE_ROW["schema"], "Share", default=0)
    registry = with_code_keys(parse_config_document({"entries": [row]}), [code])
    assert registry.find("proxy.share.iproyal") is not None
    assert registry.find("proxy.share.webshare") is None


def test_a_code_key_adds_to_the_keys_of_the_document() -> None:
    registry = with_code_keys(parse_config_document({"entries": [SHARE_ROW]}), [LIMIT])
    assert registry.entry("quota.daily_exports") is LIMIT
    assert registry.find("proxy.share.webshare") is not None


def test_refuses_a_code_key_whose_schema_differs_from_the_document() -> None:
    code = config_key("proxy.share.{provider}", {"type": "integer"}, "Share", default=0)
    with pytest.raises(LaunchwrightError) as info:
        with_code_keys(parse_config_document({"entries": [SHARE_ROW]}), [code])
    assert info.value.code == "config.registry.mismatch"
    assert info.value.context["key"] == "proxy.share.{provider}"


def test_refuses_a_document_default_that_fails_the_code_check() -> None:
    row = {**SHARE_ROW, "default": 1}
    code = config_key(
        "proxy.share.{provider}", SHARE_ROW["schema"], "Share", default=0, check=odd_refused
    )
    with pytest.raises(LaunchwrightError) as info:
        with_code_keys(parse_config_document({"entries": [row]}), [code])
    assert info.value.code == "config.registry.default"


def test_merges_a_code_key_with_a_document_entry_without_a_default() -> None:
    row = {key: value for key, value in SHARE_ROW.items() if key != "default"}
    code = config_key(
        "proxy.share.{provider}", SHARE_ROW["schema"], "Share", default=0, fallback=lambda key: 40
    )
    entry = with_code_keys(parse_config_document({"entries": [row]}), [code]).entry(
        "proxy.share.webshare"
    )
    assert entry.has_default is False
    assert entry.default_for("proxy.share.webshare") == 40


def test_refuses_one_code_key_twice_next_to_the_document() -> None:
    code = config_key("proxy.share.{provider}", SHARE_ROW["schema"], "Share", default=0)
    with pytest.raises(LaunchwrightError) as info:
        with_code_keys(parse_config_document({"entries": [SHARE_ROW]}), [code, code])
    assert info.value.code == "config.registry.duplicate"


RETRY = config_key(
    "retry.limit.{kind}",
    INTEGER,
    "Retries of one kind of job",
    default=3,
    defaults={"retry.limit.scan": 5, "retry.limit.export": 1},
)


def test_gives_a_member_its_own_default_and_the_others_the_family_default() -> None:
    assert RETRY.defaults == {"retry.limit.export": 1, "retry.limit.scan": 5}
    assert RETRY.default_for("retry.limit.scan") == 5
    assert RETRY.default_for("retry.limit.export") == 1
    assert RETRY.default_for("retry.limit.upload") == 3


@pytest.mark.parametrize(
    ("key", "defaults"),
    [
        ("retry.limit.{kind}", {"retry.other.scan": 5}),
        ("retry.limit.{kind}", {"retry.limit.scan": -1}),
        ("retry.limit", {"retry.limit.scan": 5}),
    ],
)
def test_refuses_a_member_default_that_does_not_fit_the_family(
    key: str, defaults: dict[str, int]
) -> None:
    with pytest.raises(LaunchwrightError) as info:
        config_key(key, INTEGER, "Retries", default=3, defaults=defaults)
    assert info.value.code == "config.registry.defaults"


def test_refuses_a_member_default_outside_the_parts_of_the_family() -> None:
    with pytest.raises(LaunchwrightError) as info:
        config_key(
            "retry.limit.{kind}",
            INTEGER,
            "Retries",
            default=3,
            parts={"kind": ("scan",)},
            defaults={"retry.limit.export": 1},
        )
    assert info.value.code == "config.registry.defaults"


@pytest.mark.parametrize(
    ("schema", "merge"),
    [
        ({"type": "string"}, "min"),
        ({"type": ["integer", "null"]}, "min"),
        ({"minimum": 0}, "max"),
        (INTEGER, "sum"),
    ],
)
def test_refuses_a_merge_on_a_key_that_is_not_a_number(schema: dict[str, Any], merge: str) -> None:
    default = "x" if schema.get("type") == "string" else 1
    with pytest.raises(LaunchwrightError) as info:
        config_key("quota.hard", schema, "Hard limit", default=default, merge=merge)
    assert info.value.code == "config.registry.merge"


def test_reads_the_member_defaults_and_the_merge_of_a_document_entry() -> None:
    row = {
        **SHARE_ROW,
        "defaults": {"proxy.share.webshare": 30},
        "merge": "max",
    }
    entry = parse_config_document({"entries": [row]})["proxy.share.{provider}"]
    assert (entry.default_for("proxy.share.webshare"), entry.merge) == (30, "max")
    assert entry.default_for("proxy.share.iproyal") == 0
    bad = {**SHARE_ROW, "defaults": {"proxy.share.webshare": 300}}
    with pytest.raises(LaunchwrightError) as info:
        parse_config_document({"entries": [bad]})
    assert info.value.code == "config.registry.defaults"


def test_a_code_key_gives_its_member_defaults_and_merge_to_the_document_entry() -> None:
    code = config_key(
        "proxy.share.{provider}",
        SHARE_ROW["schema"],
        "Share",
        default=0,
        defaults={"proxy.share.webshare": 30},
        merge="min",
    )
    entry = with_code_keys(parse_config_document({"entries": [SHARE_ROW]}), [code]).entry(
        "proxy.share.webshare"
    )
    assert (entry.default_for("proxy.share.webshare"), entry.merge) == (30, "min")
