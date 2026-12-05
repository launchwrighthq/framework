"""Quotas.plan: the parent chain, the summed costs, the time zones and the config limits."""

from collections.abc import Mapping

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.ratelimit import QuotaItem, QuotaLine, Quotas, RatelimitSettings

QUOTAS = {
    "exports.daily": {
        "window": "day",
        "limit": {"config": "hard_limit.{format}.exports"},
        "parent": "exports.group",
    },
    "exports.group": {"window": "day", "limit": 50, "holdSeconds": 7_200},
    "sends.daily": {"window": "day", "limit": 3},
}
CONFIG: dict[str, object] = {"hard_limit.pdf.exports": 4.7, "hard_limit.xlsx.exports": -1}
XLSX = {"format": "xlsx"}


def quotas(read: dict[str, object] | None = CONFIG) -> Quotas:
    settings = RatelimitSettings.model_validate({"quotas": QUOTAS})
    return Quotas(settings, read_config=None if read is None else read.get)


class ScopedConfig:
    """A config read that answers by the ``account`` scope of the item and records each read."""

    def __init__(self, by_account: Mapping[str, int]) -> None:
        self.by_account = by_account
        self.reads: list[tuple[str, str, dict[str, str]]] = []

    def __call__(self, key: str, item: QuotaItem) -> object:
        self.reads.append((key, item.subject, dict(item.scope)))
        return self.by_account.get(item.scope.get("account", ""))


def scoped(read: ScopedConfig) -> Quotas:
    settings = RatelimitSettings.model_validate({"quotas": QUOTAS})
    return Quotas(settings, read_config=read)


def test_reads_a_config_limit_with_the_item_and_its_scope() -> None:
    read = ScopedConfig({"a1": 9, "a2": 2})
    items = [
        {
            "policy": "exports.daily",
            "subject": s,
            "vars": {"format": "xlsx"},
            "scope": {"account": s},
        }
        for s in ("a1", "a2")
    ]
    lines = scoped(read).plan(items)
    assert [(x.subject, x.limit) for x in lines if x.policy == "exports.daily"] == [
        ("a1", 9),
        ("a2", 2),
    ]
    assert read.reads == [
        ("hard_limit.xlsx.exports", "a1", {"account": "a1"}),
        ("hard_limit.xlsx.exports", "a2", {"account": "a2"}),
    ]


def test_keeps_a_reader_that_takes_the_key_alone() -> None:
    keys: list[str] = []

    def by_key(key: str) -> object:
        keys.append(key)
        return 6

    settings = RatelimitSettings.model_validate({"quotas": QUOTAS})
    item = QuotaItem("exports.daily", "a", vars={"format": "xlsx"}, scope={"account": "a"})
    lines = Quotas(settings, read_config=by_key).plan([item])
    assert [x.limit for x in lines] == [6, 50]
    assert keys == ["hard_limit.xlsx.exports"]


def test_holds_the_item_and_its_parent_with_the_parent_subject() -> None:
    item = {
        "policy": "exports.daily",
        "subject": "acc-1",
        "tz": "Asia/Tokyo",
        "vars": {"format": "pdf"},
        "parentSubjects": {"exports.group": "grp-1"},
    }
    assert quotas().plan([item]) == [
        QuotaLine("exports.daily", "acc-1", "Asia/Tokyo", 1, 4, 3_600),
        QuotaLine("exports.group", "grp-1", "Asia/Tokyo", 1, 50, 7_200),
    ]


def test_sums_the_costs_of_one_quota_and_subject() -> None:
    items = [
        QuotaItem("sends.daily", "b", cost=2),
        QuotaItem("sends.daily", "a"),
        QuotaItem("sends.daily", "b", cost=1),
    ]
    assert [(x.subject, x.cost) for x in quotas().plan(items)] == [("b", 3), ("a", 1)]


@pytest.mark.parametrize(
    ("items", "read", "code"),
    [
        ([QuotaItem("nope", "a")], CONFIG, "ratelimit.quota.unknown"),
        ([QuotaItem("sends.daily", "a", cost=0)], CONFIG, "ratelimit.cost"),
        ([QuotaItem("sends.daily", "a", tz="Mars/Base")], CONFIG, "ratelimit.quota.tz"),
        (
            [QuotaItem("sends.daily", "a"), QuotaItem("sends.daily", "a", tz="Asia/Tokyo")],
            CONFIG,
            "ratelimit.quota.tz",
        ),
        ([QuotaItem("exports.daily", "a")], CONFIG, "ratelimit.quota.vars"),
        ([QuotaItem("exports.daily", "a", vars=XLSX)], None, "ratelimit.quota.limit"),
        ([QuotaItem("exports.daily", "a", vars=XLSX)], CONFIG, "ratelimit.quota.limit"),
        ([], CONFIG, "ratelimit.quota.empty"),
    ],
)
def test_refuses_items_it_cannot_plan(
    items: list[QuotaItem], read: dict[str, object] | None, code: str
) -> None:
    with pytest.raises(LaunchwrightError) as info:
        quotas(read).plan(items)
    assert info.value.code == code
