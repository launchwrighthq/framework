"""The key cases of fixtures/keys/cases.json. The TS tests run the same cases."""

import json
from pathlib import Path
from typing import Any

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.storage import (
    KeyTemplate,
    PresignRequest,
    StorageSettings,
    check_presign,
    storage_key,
    with_generation,
)
from launchwright.storage.services import keys
from pydantic import ValidationError

FIXTURES = Path(__file__).resolve().parents[4] / "fixtures"
CASES: dict[str, list[dict[str, Any]]] = json.loads((FIXTURES / "keys" / "cases.json").read_text())
SCHEMA = json.loads(
    (Path(__file__).resolve().parents[6] / "contracts" / "storage-keys.schema.json").read_text()
)


def code_of(fn: Any) -> str | None:
    try:
        fn()
    except LaunchwrightError as e:
        return e.code
    return None


def template_of(raw: str | dict[str, Any]) -> str | KeyTemplate:
    return raw if isinstance(raw, str) else KeyTemplate.model_validate(raw)


@pytest.mark.parametrize("case", CASES["storageKey"], ids=[c["name"] for c in CASES["storageKey"]])
def test_storage_key(case: dict[str, Any]) -> None:
    def run() -> str:
        return storage_key(
            template_of(case["template"]), case["vars"], generation=case.get("generation")
        )

    if "error" in case:
        assert code_of(run) == case["error"]
    else:
        assert run() == case["key"]


@pytest.mark.parametrize(
    "case", CASES["withGeneration"], ids=[f"{c['key']}-{c['n']}" for c in CASES["withGeneration"]]
)
def test_with_generation(case: dict[str, Any]) -> None:
    if "error" in case:
        assert code_of(lambda: with_generation(case["key"], case["n"])) == case["error"]
    else:
        assert with_generation(case["key"], case["n"]) == case["result"]


@pytest.mark.parametrize(
    "case", CASES["presignRules"], ids=[c["name"] for c in CASES["presignRules"]]
)
def test_presign_rules(case: dict[str, Any]) -> None:
    definition = KeyTemplate.model_validate(case["template"])
    r = case["request"]
    request = PresignRequest(
        r["method"], r.get("expiresIn"), r.get("contentType"), r.get("contentLength")
    )
    if "error" in case:
        assert code_of(lambda: check_presign(definition, request)) == case["error"]
    else:
        assert check_presign(definition, request) == case["expiresIn"]


def test_patterns_match_the_contract_file() -> None:
    assert (
        SCHEMA["properties"]["templates"]["propertyNames"]["pattern"] == keys.TEMPLATE_NAME_PATTERN
    )
    assert SCHEMA["$defs"]["template"]["properties"]["template"]["pattern"] == keys.TEMPLATE_PATTERN
    tenant = SCHEMA["$defs"]["template"]["anyOf"][2]["properties"]["template"]
    assert tenant["pattern"] == keys.TENANT_TEMPLATE_PATTERN
    assert SCHEMA["$defs"]["key"]["pattern"] == keys.KEY_PATTERN
    assert SCHEMA["$defs"]["key"]["not"]["pattern"] == keys.KEY_NOT_PATTERN
    rule = SCHEMA["$defs"]["presignRule"]["properties"]
    assert rule["contentTypes"]["items"]["pattern"] == keys.CONTENT_TYPE_PATTERN


def test_contract_examples_load_as_settings() -> None:
    for example in SCHEMA["examples"]:
        settings = StorageSettings.model_validate({"templates": example["templates"]})
        upload = settings.templates["media.upload"]
        assert upload.presign is not None
        assert upload.presign.put is not None
        assert upload.presign.put.max_bytes == 5368709120


@pytest.mark.parametrize(
    "templates",
    [
        {"Bad.Name": {"template": "{tenant}/a.jpg", "visibility": "public"}},
        {"a": {"template": "{tenant}/{User}/a.jpg", "visibility": "public"}},
        {"a": {"template": "{tenant}/../a.jpg", "visibility": "public"}},
        {"a": {"template": "{tenant}/a.jpg", "visibility": "secret"}},
        {"a": {"template": "{tenant}/a.jpg", "visibility": "public", "extra": 1}},
        {"a": {"template": "shared/{id}/a.jpg", "visibility": "private"}},
        {"a": {"template": "shared/{id}/a.jpg", "visibility": "private", "scope": "tenant"}},
        {"a": {"template": "{tenant}/My Exports/a.csv", "visibility": "private"}},
        {"a": {"template": "assets/a.jpg", "visibility": "public", "scope": "region"}},
        {
            "a": {
                "template": "{tenant}/a",
                "visibility": "public",
                "presign": {"put": {"maxTtlSeconds": 0}},
            }
        },
    ],
)
def test_bad_templates_are_refused(templates: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        StorageSettings.model_validate({"templates": templates})


@pytest.mark.parametrize(
    "template",
    [
        {"template": "{tenant}/Exports/Q4.CSV", "visibility": "private"},
        {"template": "Assets/{id}/logo.svg", "visibility": "private", "scope": "global"},
        {"template": "{tenant}", "visibility": "private", "scope": "tenant"},
    ],
)
def test_accepts_upper_case_literals_and_a_global_private_template(
    template: dict[str, Any],
) -> None:
    settings = StorageSettings.model_validate({"templates": {"a": template}})
    assert settings.templates["a"].template == template["template"]


@pytest.mark.parametrize(
    ("key", "valid"),
    [
        ("t1/dt=2026-11-20/a.parquet", True),
        ("t1/.thumbs/a.jpg", True),
        (".well-known/x", True),
        ("t1/..", False),
        ("t1/./a", False),
        ("../a", False),
        ("t1/.g0/a.jpg", False),
        ("t1/a.g0", False),
    ],
)
def test_assert_key_takes_an_equals_sign_and_one_leading_dot(key: str, valid: bool) -> None:
    assert code_of(lambda: keys.assert_key(key)) == (None if valid else "storage.key.invalid")
