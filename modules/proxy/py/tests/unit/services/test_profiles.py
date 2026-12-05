"""One driver object per profile, and the boot errors that name the key."""

import pytest
from launchwright.kernel import BootError
from launchwright.proxy import ProxyProfiles, ProxySettings, WebshareProxyProvider
from launchwright.testing import FakeClock


def profiles(raw: dict[str, dict[str, object]]) -> ProxyProfiles:
    return ProxyProfiles(ProxySettings.model_validate({"profiles": raw}).profiles, FakeClock().now)


def test_builds_one_driver_per_profile_on_one_driver_kind() -> None:
    p = profiles(
        {
            "webshare_dc": {"driver": "webshare", "apiKey": "k", "planId": "10000"},
            "webshare_re": {"driver": "webshare", "apiKey": "k", "planId": 10001},
        }
    )
    dc, re = p.get("webshare_dc"), p.get("webshare_re")
    assert isinstance(dc, WebshareProxyProvider)
    assert isinstance(re, WebshareProxyProvider)
    assert [(d.name, d.profile, d.plan) for d in (dc, re)] == [
        ("webshare", "webshare_dc", "10000"),
        ("webshare", "webshare_re", "10001"),
    ]
    assert p.get("webshare_dc") is dc


@pytest.mark.parametrize(
    ("raw", "key"),
    [
        ({"driver": "webshare"}, "proxy.profiles.p.apiKey"),
        ({"driver": "webshare", "apiKey": "k", "colour": "red"}, "proxy.profiles.p.colour"),
        ({"driver": "nope"}, "proxy.profiles.p.driver"),
        (
            {"driver": "iproyal", "username": "u", "password": "x_session-abc"},
            "proxy.profiles.p.password",
        ),
    ],
)
def test_fails_boot_with_the_key_of_the_bad_field(raw: dict[str, object], key: str) -> None:
    with pytest.raises(BootError) as caught:
        profiles({"p": raw}).check(".env")
    assert caught.value.key == key
    assert "x_session-abc" not in f"{caught.value} {caught.value.context}"


def test_takes_a_numeric_string_for_a_number_field() -> None:
    p = profiles({"ipr": {"driver": "iproyal", "username": "u", "password": "p", "port": "8080"}})
    assert p.get("ipr").config.port == 8080  # type: ignore[attr-defined]
