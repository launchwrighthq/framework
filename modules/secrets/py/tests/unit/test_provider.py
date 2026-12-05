import base64
from collections.abc import Iterator
from pathlib import Path

import httpx
import pytest
from launchwright.kernel import BootError, LaunchwrightError, Provider, Settings, make_container
from launchwright.kernel.key_words import RedactLists, redact_lists, set_redact_lists
from launchwright.secrets import (
    REDACTED,
    AwsSsmDriver,
    SealedBox,
    SealedSettings,
    SecretsManager,
    SecretsProvider,
    SecretsSettings,
    build_sealed_box,
    redact,
)
from launchwright.testing import recorded_http

SEALED = {
    "key": base64.b64encode(bytes([1]) * 32).decode(),
    "indexKey": base64.b64encode(bytes([2]) * 32).decode(),
}


@pytest.fixture(autouse=True)
def project_lists() -> Iterator[None]:
    yield
    set_redact_lists()


async def test_provides_the_sealed_box() -> None:
    container = make_container(
        [SecretsProvider()], {"secrets": {"default": "file", "sealed": SEALED}}
    )
    box = await container.get(SealedBox)
    assert box.open(box.seal("x", "a"), "a") == "x"
    await container.close()


def test_bad_key_fails_boot_with_the_key_named() -> None:
    settings = {"secrets": {"sealed": {**SEALED, "indexKey": "c2hvcnQ="}}}
    with pytest.raises(BootError) as info:
        make_container([SecretsProvider()], settings, env_file=".env.production")
    assert info.value.key == "secrets.sealed.indexKey"
    assert ".env.production" in str(info.value)
    assert "c2hvcnQ=" not in str(info.value)


async def test_boots_without_an_index_key_and_refuses_a_blind_index() -> None:
    settings = {"secrets": {"sealed": {"key": SEALED["key"]}}}
    container = make_container([SecretsProvider()], settings)
    box = await container.get(SealedBox)
    with pytest.raises(LaunchwrightError) as info:
        box.blind_index("alice@example.com")
    assert info.value.code == "secrets.sealed.no_index"
    await container.close()


async def test_sealed_box_without_settings_raises_at_first_use() -> None:
    container = make_container([SecretsProvider()], {})
    with pytest.raises(BootError) as info:
        await container.get(SealedBox)
    assert info.value.key == "secrets.sealed.key"
    await container.close()


async def test_provides_a_sealed_box_with_the_keys_of_the_named_env_keys() -> None:
    sealed = {"indexKey": SEALED["indexKey"], "keys": {"k1": "LW_TEST_SEALED_K1"}, "current": "k1"}
    provider = SecretsProvider(env={"LW_TEST_SEALED_K1": SEALED["key"]})
    container = make_container([provider], {"secrets": {"sealed": sealed}})
    box = await container.get(SealedBox)
    assert box.seal("x", "a").startswith("v2.k1.")
    await container.close()


def test_builds_the_box_from_the_given_env_and_names_an_unset_env_key() -> None:
    sealed = SealedSettings.model_validate(
        {"indexKey": SEALED["indexKey"], "keys": {"k1": "SEAL_KEY_2026"}, "current": "k1"}
    )
    box = build_sealed_box(SecretsSettings(sealed=sealed), {"SEAL_KEY_2026": SEALED["key"]})
    assert box.current_key_id == "k1"
    with pytest.raises(BootError) as info:
        build_sealed_box(SecretsSettings(sealed=sealed), {})
    assert info.value.key == "secrets.sealed.keys.k1"
    assert isinstance(info.value.__cause__, LaunchwrightError)
    assert info.value.__cause__.message == "the env key SEAL_KEY_2026 of key id k1 is not set"


def test_refuses_a_key_value_in_keys_which_takes_env_key_names() -> None:
    value = base64.b64encode(bytes([3]) * 32).decode()
    settings = {"secrets": {"sealed": {**SEALED, "keys": {"k1": value}}}}
    with pytest.raises(BootError) as info:
        make_container([SecretsProvider()], settings)
    assert info.value.key == "secrets.sealed.keys.k1"
    assert value not in str(info.value)


def test_unknown_current_key_id_fails_boot_with_the_key_named() -> None:
    env = {"LW_TEST_SEALED_K1": base64.b64encode(bytes([3]) * 32).decode()}
    sealed = {**SEALED, "keys": {"k1": "LW_TEST_SEALED_K1"}}
    with pytest.raises(BootError) as info:
        make_container(
            [SecretsProvider(env=env)], {"secrets": {"sealed": {**sealed, "current": "k9"}}}
        )
    assert info.value.key == "secrets.sealed.current"


async def test_reads_the_env_keys_from_the_loaded_env_slice(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("LW_TEST_SEALED_K1", base64.b64encode(bytes([7]) * 32).decode())
    sealed = {"indexKey": SEALED["indexKey"], "keys": {"k1": "LW_TEST_SEALED_K1"}}
    provider = SecretsProvider(env={"LW_TEST_SEALED_K1": SEALED["key"]})
    container = make_container([provider], {"secrets": {"sealed": sealed}})
    box = await container.get(SealedBox)
    expected = SealedBox(None, SEALED["indexKey"], keys={"k1": SEALED["key"]})
    assert expected.open(box.seal("x", "a"), "a") == "x"
    await container.close()


async def test_reads_no_key_of_the_process_env_without_an_env_slice(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("LW_TEST_SEALED_K1", SEALED["key"])
    sealed = {"indexKey": SEALED["indexKey"], "keys": {"k1": "LW_TEST_SEALED_K1"}}
    container = make_container([SecretsProvider()], {"secrets": {"sealed": sealed}})
    with pytest.raises(BootError) as info:
        await container.get(SealedBox)
    assert info.value.key == "secrets.sealed.keys.k1"
    await container.close()


async def test_does_not_read_a_key_outside_the_loaded_env_slice(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("LW_TEST_SEALED_K1", SEALED["key"])
    sealed = {"indexKey": SEALED["indexKey"], "keys": {"k1": "LW_TEST_SEALED_K1"}}
    container = make_container([SecretsProvider(env={})], {"secrets": {"sealed": sealed}})
    with pytest.raises(BootError) as info:
        await container.get(SealedBox)
    assert info.value.key == "secrets.sealed.keys.k1"
    await container.close()


NO_KEY = {
    "indexKey": SEALED["indexKey"],
    "keys": {"k2026": "SEAL_KEY_2026", "k2025": "OLD_KEY"},
    "current": "k2026",
}


class Sealer(Provider):
    """A module that seals: its boot builds the sealed box, as a sealed field needs it."""

    name = "sealer"
    requires = ("secrets",)

    def boot(self, settings: Settings) -> None:
        build_sealed_box(settings.section("secrets", SecretsSettings), {})


async def test_boots_with_redaction_when_the_env_sets_no_env_key_and_no_key_is_set() -> None:
    settings = {"secrets": {"sealed": NO_KEY, "redact": {"words": ["otp"]}}}
    container = make_container([SecretsProvider(env={})], settings, announce=False)
    assert redact({"otp": "123456", "name": "a"}) == {"otp": REDACTED, "name": "a"}
    await container.close()


async def test_raises_secrets_sealed_key_naming_the_env_key_at_the_first_sealed_box_use() -> None:
    container = make_container([SecretsProvider(env={})], {"secrets": {"sealed": NO_KEY}})
    with pytest.raises(BootError) as info:
        await container.get(SealedBox)
    assert (info.value.code, info.value.key) == ("secrets.sealed.key", "secrets.sealed.keys.k2026")
    await container.close()


def test_fails_boot_with_secrets_sealed_key_when_the_env_sets_one_env_key_and_lacks_another() -> (
    None
):
    provider = SecretsProvider(env={"SEAL_KEY_2026": SEALED["key"]})
    with pytest.raises(BootError) as info:
        make_container([provider], {"secrets": {"sealed": NO_KEY}})
    assert (info.value.code, info.value.key) == ("secrets.sealed.key", "secrets.sealed.keys.k2025")


def test_fails_boot_with_secrets_sealed_key_when_a_module_builds_the_box_in_its_boot() -> None:
    with pytest.raises(BootError) as info:
        make_container([SecretsProvider(env={}), Sealer()], {"secrets": {"sealed": NO_KEY}})
    assert (info.value.code, info.value.key) == ("secrets.sealed.key", "secrets.sealed.keys.k2026")


async def test_gives_the_redact_lists_of_the_settings_to_every_redaction() -> None:
    redact = {"words": ["otp"], "allow": ["sort_key"]}
    container = make_container([SecretsProvider()], {"secrets": {"redact": redact}}, announce=False)
    await container.close()
    assert redact_lists() == RedactLists(words=("otp",), allow=("sort_key",))


async def test_clears_the_lists_of_an_earlier_app_when_the_settings_have_none() -> None:
    set_redact_lists(words=["otp"])
    container = make_container([SecretsProvider()], {"secrets": {}}, announce=False)
    await container.close()
    assert redact_lists() == RedactLists()


def test_fails_boot_for_a_redact_word_without_a_letter_or_a_digit() -> None:
    settings = {"secrets": {"redact": {"words": ["--"]}}}
    with pytest.raises(BootError) as info:
        make_container([SecretsProvider()], settings, announce=False)
    assert (info.value.code, info.value.context["word"]) == ("kernel.redact.word", "--")


STORE_FILE = Path(__file__).parents[3] / "fixtures" / "store" / "store.env.example"
SSM = {
    "driver": "aws-ssm",
    "region": "eu-central-1",
    "path": "/myapp/prod/",
    "accessKeyId": "AKIDFIXTURESTATIC001",
    "secretAccessKey": "fixture-static-secret",
}


async def test_reads_a_key_from_the_file_store_and_from_recorded_aws_ssm() -> None:
    settings = {"secrets": {"drivers": {"file": {"path": str(STORE_FILE)}, "ssm": SSM}}}
    container = make_container([SecretsProvider()], settings, announce=False)
    store = await container.get(SecretsManager)
    ssm = recorded_http("fixtures/http/aws-ssm/get-parameter.json")
    store.extend("aws-ssm", lambda cfg: AwsSsmDriver(cfg, client=httpx.AsyncClient(transport=ssm)))
    assert await store.get("DB_USER") == "app_user"
    assert await store.driver("ssm").get("DB_PASSWORD") == "fixture-password-1"
    assert await store.driver("ssm").get("NO_SUCH_KEY") is None
    with pytest.raises(LaunchwrightError) as info:
        await store.driver("ssm").get("API_TOKEN")
    assert (info.value.code, info.value.message) == (
        "secrets.aws-ssm.get",
        'aws-ssm: get of "API_TOKEN" failed (AccessDeniedException)',
    )
    assert ssm.remaining() == 0
    await container.close()


async def test_refuses_the_github_store_which_the_python_side_does_not_read() -> None:
    settings = {"secrets": {"default": "github", "drivers": {"github": {"owner": "acme"}}}}
    container = make_container([SecretsProvider()], settings, announce=False)
    store = await container.get(SecretsManager)
    with pytest.raises(LaunchwrightError) as info:
        store.driver()
    assert info.value.code == "kernel.driver.unknown"
    await container.close()
