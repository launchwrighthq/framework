"""Section ``ratelimit``: the quotas (names, windows, limits, parents) and the sweep."""

import pytest
from launchwright.ratelimit import ConfigLimit, RatelimitSettings, SweepSettings
from pydantic import ValidationError


def test_reads_a_quota_with_a_config_limit_and_a_parent() -> None:
    settings = RatelimitSettings.model_validate(
        {
            "quotas": {
                "exports.daily": {
                    "window": "day",
                    "limit": {"config": "a.{p}"},
                    "parent": "exports.group",
                },
                "exports.group": {"window": "day", "limit": 9, "holdSeconds": 60},
            }
        }
    )
    assert settings.quotas["exports.daily"].limit == ConfigLimit(config="a.{p}")
    assert settings.quotas["exports.daily"].hold_seconds == 3_600
    assert settings.quotas["exports.group"].hold_seconds == 60


@pytest.mark.parametrize(
    ("quotas", "message"),
    [
        ({"a": {"window": "day", "limit": 1, "parent": "b"}}, 'names parent "b", which is not'),
        (
            {
                "a": {"window": "day", "limit": 1, "parent": "b"},
                "b": {"window": "day", "limit": 1, "parent": "a"},
            },
            'the parents of quota "a" form a cycle',
        ),
        ({"A": {"window": "day", "limit": 1}}, 'quota name "A" must be lower case'),
        ({"a": {"window": "hour", "limit": 1}}, "Input should be 'day'"),
        ({"a": {"window": "day", "limit": -1}}, "greater than or equal to 0"),
    ],
)
def test_refuses_a_quota_section_that_cannot_run(quotas: dict[str, object], message: str) -> None:
    with pytest.raises(ValidationError) as info:
        RatelimitSettings.model_validate({"quotas": quotas})
    assert message in str(info.value)


def test_reads_the_sweep_section_with_the_ts_defaults() -> None:
    assert RatelimitSettings().sweep == SweepSettings(
        enabled=True, cron="*/10 * * * *", batch=1_000, quota_days=30
    )
    found = RatelimitSettings.model_validate({"sweep": {"quotaDays": 7, "batch": 50}}).sweep
    assert (found.quota_days, found.batch) == (7, 50)
