from pathlib import Path
from typing import Any

import pytest
from launchwright.kernel import BootError, LaunchwrightError, make_container
from launchwright.storage import LocalStorageDriver, StorageManager, StorageProvider

SECRET = "local-signing-key-for-tests-only-0123456789"
TEMPLATES = {
    "media.poster": {
        "template": "{tenant}/{module}/{id}/poster.jpg",
        "generation": True,
        "visibility": "public",
    },
    "media.upload": {
        "template": "{tenant}/{module}/{id}/source.mp4",
        "visibility": "private",
        "presign": {"put": {"maxTtlSeconds": 900, "maxBytes": 1000, "contentTypes": ["video/mp4"]}},
    },
}


def boot_error(storage: dict[str, Any]) -> BootError:
    with pytest.raises(BootError) as info:
        make_container([StorageProvider()], {"storage": storage}, env_file=".env.local")
    return info.value


async def test_provider_binds_the_manager_with_the_local_driver(tmp_path: Path) -> None:
    container = make_container(
        [StorageProvider()], {"storage": {"drivers": {"local": {"root": str(tmp_path)}}}}
    )
    manager = await container.get(StorageManager)
    driver = manager.driver()
    assert isinstance(driver, LocalStorageDriver)
    driver.put("t1/a.txt", "hello")
    assert manager.driver("local").get("t1/a.txt") == b"hello"
    await container.close()


def test_boot_names_a_missing_s3_key() -> None:
    error = boot_error({"default": "s3", "drivers": {"s3": {"region": "auto"}}})
    assert error.key == "storage.drivers.s3.bucket"
    assert error.module == "storage"
    assert error.env_file == ".env.local"
    assert "storage.drivers.s3.bucket" in str(error)


def test_boot_refuses_static_s3_credentials_with_empty_keys() -> None:
    s3 = {"bucket": "media", "credentials": "static", "accessKeyId": "", "secretAccessKey": ""}
    with pytest.raises(LaunchwrightError) as info:
        make_container([StorageProvider()], {"storage": {"default": "s3", "drivers": {"s3": s3}}})
    assert info.value.code == "storage.s3.credentials"


def test_boot_names_a_missing_local_signing_key_and_an_unknown_driver() -> None:
    local = boot_error({"drivers": {"local": {"baseUrl": "http://localhost:3000/_storage"}}})
    assert local.key == "storage.drivers.local.signingKey"
    assert boot_error({"default": "ftp"}).key == "storage.default"


def test_boot_refuses_a_bad_template() -> None:
    error = boot_error(
        {
            "default": "fake",
            "templates": {"media.x": {"template": "shared/{id}", "visibility": "private"}},
        }
    )
    assert error.key is not None
    assert error.key.startswith("storage.templates.media.x")


def manager(tmp_path: Path) -> StorageManager:
    return StorageManager(
        {
            "default": "local",
            "drivers": {
                "local": {
                    "root": str(tmp_path),
                    "baseUrl": "http://localhost:3000/_storage",
                    "signingKey": SECRET,
                },
                "fake": {},
            },
            "templates": TEMPLATES,
        }
    )


def test_manager_makes_keys(tmp_path: Path) -> None:
    m = manager(tmp_path)
    assert m.key("media.poster", {"tenant": "t1", "module": "media", "id": 42}, generation=2) == (
        "t1/media/42/poster.g2.jpg"
    )
    with pytest.raises(LaunchwrightError) as info:
        m.key("media.none", {})
    assert info.value.code == "storage.template.unknown"


def test_manager_presigns_inside_the_rules(tmp_path: Path) -> None:
    m = manager(tmp_path)
    variables = {"tenant": "t1", "module": "media", "id": 7}
    ok = m.presign(
        "media.upload", variables, method="PUT", content_type="video/mp4", content_length=500
    )
    assert (ok.key, ok.expires_in, dict(ok.headers)) == (
        "t1/media/7/source.mp4",
        900,
        {"content-type": "video/mp4"},
    )
    local = m.driver("local")
    assert isinstance(local, LocalStorageDriver)
    grant = local.verify(ok.url, ok.key, method="PUT")
    assert grant is not None
    assert grant.content_type == "video/mp4"
    for kwargs in (
        {"content_type": "text/html", "content_length": 5},
        {"content_type": "video/mp4", "content_length": 5, "expires_in": 901},
    ):
        with pytest.raises(LaunchwrightError) as info:
            m.presign("media.upload", variables, method="PUT", **kwargs)  # type: ignore[arg-type]
        assert info.value.code == "storage.presign.refused"


def test_manager_refuses_presign_without_the_capability(tmp_path: Path) -> None:
    m = StorageManager({"drivers": {"local": {"root": str(tmp_path)}}, "templates": TEMPLATES})
    with pytest.raises(LaunchwrightError) as info:
        m.presign(
            "media.poster", {"tenant": "t1", "module": "media", "id": 1}, method="GET", generation=1
        )
    assert info.value.code == "storage.capability.missing"
