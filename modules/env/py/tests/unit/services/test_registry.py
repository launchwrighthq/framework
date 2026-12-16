"""The Python registry reads the same fixtures as the TS tests and gives the same results."""

from __future__ import annotations

import json
from dataclasses import asdict
from pathlib import Path

import pytest
from launchwright.env import (
    BUILD_KEYS,
    EnvFamily,
    EnvKey,
    EnvRegistry,
    EnvRegistryError,
    declared_key,
    key_in_environment,
    load_env_registry,
    slice_env,
)
from launchwright.kernel import LaunchwrightError

FIXTURES = Path(__file__).resolve().parents[4] / "fixtures"
FIXTURE_PATHS = [FIXTURES / "registry" / "env.toml", FIXTURES / "registry" / "project" / "env.toml"]

DECLARED = """[keys.PORT]
type = "int"
secret = false
block = "Server"
summary = "Port the server listens on"
"""


def as_json(registry: object) -> dict:
    """The registry as the TS side serialises it: no field that is None."""
    data = asdict(registry)  # type: ignore[call-overload]
    for table in ("keys", "families"):
        data[table] = [{k: v for k, v in entry.items() if v is not None} for entry in data[table]]
    return data


def test_lists_the_members_of_each_key_family_like_the_ts_side() -> None:
    expected = json.loads(
        (FIXTURES / "registry" / "families" / "expected.json").read_text(encoding="utf-8")
    )
    registry = load_env_registry([FIXTURES / "registry" / "families" / "env.toml"])
    assert as_json(registry) == expected
    assert [key.name for key in registry.keys] == [key["name"] for key in expected["keys"]]


def test_declares_a_family_member_that_no_file_lists_yet() -> None:
    registry = load_env_registry([FIXTURES / "registry" / "families" / "env.toml"])
    member = declared_key(registry, "BOT_TOKEN_EAST")
    assert member is not None
    assert (member.secret, member.block, member.family) == (True, "Bots", "BOT_TOKEN_<SLUG>")
    assert declared_key(registry, "BOT_TOKEN_") is None
    assert declared_key(registry, "LLM_OPENAI_KEY") is None


def files(tmp_path: Path, *texts: str) -> list[Path]:
    paths = []
    for index, text in enumerate(texts):
        path = tmp_path / f"{index}.env.toml"
        path.write_text(text, encoding="utf-8")
        paths.append(path)
    return paths


def problems(tmp_path: Path, *texts: str) -> list[str]:
    paths = files(tmp_path, *texts)
    with pytest.raises(EnvRegistryError) as caught:
        load_env_registry(paths)
    found = []
    for problem in caught.value.problems:
        for index, path in enumerate(paths):
            problem = problem.replace(str(path), f"<{index}>")
        found.append(problem)
    return found


def test_merge_matches_the_ts_result() -> None:
    expected = json.loads((FIXTURES / "registry" / "expected.json").read_text(encoding="utf-8"))
    registry = load_env_registry(FIXTURE_PATHS)
    assert as_json(registry) == expected
    assert [key.name for key in registry.keys] == [key["name"] for key in expected["keys"]]
    assert list(registry.environments["local"]) == list(expected["environments"]["local"])


def test_slice_matches_the_ts_result() -> None:
    expected = json.loads((FIXTURES / "slice" / "expected.json").read_text(encoding="utf-8"))
    registry = load_env_registry(FIXTURE_PATHS)
    for environment, apps in expected.items():
        for app, values in apps.items():
            sliced = slice_env(registry, app, registry.environments.get(environment, {}))
            assert sliced == values, f"{environment}/{app}"
            assert list(sliced) == list(values)


def test_slice_drops_an_undeclared_key() -> None:
    registry = load_env_registry(FIXTURE_PATHS)
    assert slice_env(registry, "ai", {"UNDECLARED": "x", "LOG_JSON": "false"}) == {
        "LOG_JSON": "false"
    }


def test_slice_keeps_an_unlisted_family_member_for_the_apps_of_the_family() -> None:
    family = EnvFamily(
        name="BOT_TOKEN_<SLUG>",
        type="string",
        secret=True,
        required=False,
        summary="s",
        block="Bots",
        apps=["api"],
        members=["WEST"],
    )
    west = EnvKey(
        name="BOT_TOKEN_WEST",
        type="string",
        secret=True,
        required=False,
        summary="s",
        block="Bots",
        apps=["api"],
        family=family.name,
    )
    registry = EnvRegistry(keys=[west], families=[family])
    values = {"BOT_TOKEN_WEST": "w", "BOT_TOKEN_EAST": "e", "UNDECLARED": "x"}
    assert slice_env(registry, "api", values) == {"BOT_TOKEN_WEST": "w", "BOT_TOKEN_EAST": "e"}
    assert slice_env(registry, "worker", values) == {}


def test_slice_gives_no_app_a_key_or_family_member_of_scope_tool(tmp_path: Path) -> None:
    named = DECLARED.replace("[keys.PORT]", "[keys.ASSETS_NAMED]")
    named += 'scope = "tool"\napps = ["api"]\n'
    registry = load_env_registry(files(tmp_path, named + "\n" + TOOL_FAMILY + "\n" + DECLARED))
    values = {
        "ASSETS_NAMED": "1",
        "ASSETS_GL_ACCESS_KEY_ID": "g",
        "ASSETS_SEED_ACCESS_KEY_ID": "s",
        "PORT": "3000",
    }
    assert slice_env(registry, "api", values) == {"PORT": "3000"}


def test_required_defaults_to_false(tmp_path: Path) -> None:
    key = load_env_registry(files(tmp_path, DECLARED)).keys[0]
    assert (key.name, key.required, key.default, key.apps) == ("PORT", False, None, None)


def test_invalid_toml_names_the_file_never_the_source(tmp_path: Path) -> None:
    found = problems(tmp_path, '[environments.local]\nTOKEN = "secret-value-0" junk\n')
    assert len(found) == 1
    assert found[0].startswith("<0>: not valid TOML: line 2, column ")
    assert "secret-value-0" not in found[0]


def test_unknown_table_field_and_bad_key_name(tmp_path: Path) -> None:
    text = f'{DECLARED}color = "red"\n\n[extra]\nA = "1"\n\n[keys.lower_case]\ntype = "int"\n'
    assert problems(tmp_path, text) == [
        "<0>: unknown top-level table 'extra'",
        "<0>: key PORT: unknown field 'color'",
        "<0>: key name 'lower_case' is not UPPER_SNAKE_CASE",
    ]


def test_field_of_the_wrong_type(tmp_path: Path) -> None:
    text = (
        '[keys.PORT]\ntype = "number"\nsecret = "no"\nrequired = 1\n'
        'apps = "api"\nsummary = ["x"]\nblock = 3\n'
    )
    assert problems(tmp_path, text) == [
        "<0>: key PORT: field 'type' must be one of "
        "string, int, bool, url, enum, json, float, decimal, path",
        "<0>: key PORT: field 'secret' must be a boolean",
        "<0>: key PORT: field 'required' must be a boolean",
        "<0>: key PORT: field 'apps' must be a list of app names",
        "<0>: key PORT: field 'summary' must be one line of text",
        "<0>: key PORT: field 'block' must be a string",
    ]


def test_keeps_the_scope_of_a_key_and_leaves_it_unset_when_no_file_names_it(
    tmp_path: Path,
) -> None:
    registry = load_env_registry(files(tmp_path, DECLARED, '[keys.PORT]\nscope = "both"\n'))
    assert registry.keys[0].scope == "both"
    assert load_env_registry(files(tmp_path, DECLARED)).keys[0].scope is None


def test_refuses_a_scope_outside_app_operator_both_and_tool(tmp_path: Path) -> None:
    assert problems(tmp_path, DECLARED + 'scope = "ci"\n') == [
        "<0>: key PORT: field 'scope' must be one of app, operator, both, tool",
    ]


TOOL_FAMILY = """[families."ASSETS_<STORE>_ACCESS_KEY_ID"]
type = "string"
secret = true
block = "Assets"
summary = "Access key of a store"
scope = "tool"
members = ["GL"]
"""


def test_accepts_scope_tool_on_a_key_and_on_a_family(tmp_path: Path) -> None:
    registry = load_env_registry(files(tmp_path, DECLARED + 'scope = "tool"\n\n' + TOOL_FAMILY))
    assert [(key.name, key.scope) for key in registry.keys] == [
        ("PORT", "tool"),
        ("ASSETS_GL_ACCESS_KEY_ID", "tool"),
    ]
    member = declared_key(registry, "ASSETS_SEED_ACCESS_KEY_ID")
    assert member is not None
    assert member.scope == "tool"


def test_lets_the_project_scope_win_over_a_module_tool_scope(tmp_path: Path) -> None:
    project = '[keys.PORT]\nscope = "app"\n'
    registry = load_env_registry(files(tmp_path, DECLARED + 'scope = "tool"\n', project))
    assert registry.keys[0].scope == "app"
    tool = load_env_registry(files(tmp_path, DECLARED, '[keys.PORT]\nscope = "tool"\n'))
    assert tool.keys[0].scope == "tool"


def test_block_title_breaks_l1(tmp_path: Path) -> None:
    assert problems(tmp_path, DECLARED.replace('"Server"', '"Server:"')) == [
        "<0>: key PORT: field 'block': the header title ends in a colon",
    ]


def test_missing_field_after_the_merge(tmp_path: Path) -> None:
    found = problems(
        tmp_path, '[keys.PORT]\ntype = "int"\nblock = "Server"\n', "[keys.PORT]\nrequired = true\n"
    )
    assert found == [
        "<0>: key PORT: missing field 'secret'",
        "<0>: key PORT: missing field 'summary'",
    ]


def test_enum_and_default_checks_never_print_the_value(tmp_path: Path) -> None:
    text = (
        f'{DECLARED}default = "secret-value-1"\n\n'
        '[keys.MODE]\ntype = "enum"\nsecret = false\nblock = "Server"\nsummary = "Mode"\n\n'
        '[keys.FLAG]\ntype = "bool"\nsecret = false\nblock = "Server"\nsummary = "Flag"\n'
        'enum = ["a"]\n'
    )
    found = problems(tmp_path, text)
    assert found == [
        "<0>: key PORT: default does not match type 'int'",
        "<0>: key MODE: type 'enum' needs a non-empty 'enum' list",
        "<0>: key FLAG: field 'enum' is set but the type is 'bool'",
    ]
    assert "secret-value-1" not in "\n".join(found)


def test_checks_an_example_against_the_type_like_a_default(tmp_path: Path) -> None:
    found = problems(tmp_path, f'{DECLARED}default = "8080"\nexample = "secret-value-3"\n')
    assert found == ["<0>: key PORT: example does not match type 'int'"]
    assert "secret-value-3" not in "\n".join(found)


def test_refuses_a_multiline_example_and_a_launcher_that_is_not_a_boolean(
    tmp_path: Path,
) -> None:
    assert problems(tmp_path, f'{DECLARED}example = """a\nb"""\nlauncher = "yes"\n') == [
        "<0>: key PORT: field 'example' must be one line of text",
        "<0>: key PORT: field 'launcher' must be a boolean",
    ]


def test_refuses_a_key_or_a_family_that_is_both_required_and_set_by_a_launcher(
    tmp_path: Path,
) -> None:
    family = (
        '[families."SHARD_<N>_PORT"]\ntype = "int"\nsecret = false\nblock = "Shards"\n'
        'summary = "s"\nrequired = true\nlauncher = true\n'
    )
    found = problems(tmp_path, f"{DECLARED}required = true\nlauncher = true\n\n{family}")
    assert found == [
        "<0>: key PORT: 'required' and 'launcher' cannot both be true:"
        " no env file holds a launcher key",
        "<0>: family SHARD_<N>_PORT: 'required' and 'launcher' cannot both be true:"
        " no env file holds a launcher key",
    ]


def test_gives_a_family_member_the_example_and_launcher_of_its_family(tmp_path: Path) -> None:
    text = (
        '[families."SHARD_<N>_PORT"]\ntype = "int"\nsecret = false\nblock = "Shards"\n'
        'summary = "s"\nexample = "7000"\nlauncher = true\n'
    )
    member = declared_key(load_env_registry(files(tmp_path, text)), "SHARD_EU_PORT")
    assert member is not None
    assert (member.example, member.launcher, member.family) == ("7000", True, "SHARD_<N>_PORT")


def test_keeps_the_environments_list_of_a_key_and_of_a_family_member() -> None:
    registry = load_env_registry(FIXTURE_PATHS)
    rate = next(key for key in registry.keys if key.name == "LOG_SAMPLE_RATE")
    assert rate.environments == ["local", "staging"]
    assert (key_in_environment(rate, "staging"), key_in_environment(rate, "production")) == (
        True,
        False,
    )
    log_json = next(key for key in registry.keys if key.name == "LOG_JSON")
    assert key_in_environment(log_json, "production")
    families = load_env_registry([FIXTURES / "registry" / "families" / "env.toml"])
    member = declared_key(families, "LLM_ANTHROPIC_API_KEY")
    assert member is not None
    assert member.environments == ["local", "production"]


@pytest.mark.parametrize("value", ['"production"', "[]", '["Production"]', "[1]"])
def test_refuses_an_environments_field_that_is_not_a_list_of_names(
    tmp_path: Path, value: str
) -> None:
    assert problems(tmp_path, f"{DECLARED}environments = {value}\n") == [
        "<0>: key PORT: field 'environments' must be a non-empty list of environment names",
    ]


def test_refuses_a_value_in_an_environment_that_the_list_leaves_out(tmp_path: Path) -> None:
    family = (
        '[families."SHARD_<N>_URL"]\ntype = "string"\nsecret = true\nblock = "Shards"\n'
        'summary = "s"\nenvironments = ["production"]\n'
    )
    found = problems(
        tmp_path,
        f'{DECLARED}environments = ["production", "staging"]\n\n{family}',
        '[environments.local]\nPORT = "secret-value-4"\nSHARD_EU_URL = "secret-value-5"\n\n'
        '[environments.staging]\nPORT = "8080"\n',
    )
    assert found == [
        "<1>: environment 'local': key PORT: its 'environments' list leaves out this environment",
        "<1>: environment 'local': key SHARD_EU_URL: its 'environments' list leaves out this"
        " environment",
    ]
    assert "secret-value-4" not in "\n".join(found)
    assert "secret-value-5" not in "\n".join(found)


def test_environment_values_never_print_the_value(tmp_path: Path) -> None:
    found = problems(
        tmp_path,
        DECLARED,
        '[environments.local]\nPORT = "secret-value-2"\nOTHER = "x"\n\n'
        "[environments.ci]\nPORT = 80\n",
    )
    assert found == [
        "<1>: environment 'local': key PORT: value does not match type 'int'",
        "<1>: environment 'local': key OTHER is not declared in any env.toml",
        "<1>: environment 'ci': key PORT: value must be a string",
    ]
    assert "secret-value-2" not in "\n".join(found)


def test_empty_value_matches_every_type(tmp_path: Path) -> None:
    registry = load_env_registry(files(tmp_path, DECLARED, '[environments.local]\nPORT = ""\n'))
    assert registry.environments == {"local": {"PORT": ""}}


def test_value_of_more_than_one_line(tmp_path: Path) -> None:
    found = problems(
        tmp_path, DECLARED.replace('"int"', '"string"'), '[environments.local]\nPORT = """a\nb"""\n'
    )
    assert found == ["<1>: environment 'local': key PORT: value must be one line"]


def test_url_and_json_values(tmp_path: Path) -> None:
    url = '[keys.U]\ntype = "url"\nsecret = false\nblock = "Server"\nsummary = "U"\n'
    blob = '[keys.J]\ntype = "json"\nsecret = false\nblock = "Server"\nsummary = "J"\n'
    assert problems(tmp_path, url + blob, '[environments.local]\nU = "localhost"\nJ = "NaN"\n') == [
        "<1>: environment 'local': key U: value does not match type 'url'",
        "<1>: environment 'local': key J: value does not match type 'json'",
    ]


def test_accepts_float_decimal_and_path_values_and_refuses_a_bad_number(tmp_path: Path) -> None:
    keys = "".join(
        f'[keys.{name}]\ntype = "{type_}"\nsecret = false\nblock = "Server"\nsummary = "{name}"\n'
        for name, type_ in (("F", "float"), ("D", "decimal"), ("P", "path"))
    )
    good = '[environments.local]\nF = "-1.5e3"\nD = "10.25"\nP = "data/cache"\n'
    registry = load_env_registry(files(tmp_path, keys, good))
    assert registry.environments == {"local": {"F": "-1.5e3", "D": "10.25", "P": "data/cache"}}
    assert problems(tmp_path, keys, '[environments.local]\nF = "inf"\nD = "1e3"\n') == [
        "<1>: environment 'local': key F: value does not match type 'float'",
        "<1>: environment 'local': key D: value does not match type 'decimal'",
    ]


def test_unreadable_file(tmp_path: Path) -> None:
    missing = tmp_path / "missing" / "env.toml"
    with pytest.raises(EnvRegistryError) as caught:
        load_env_registry([missing])
    assert caught.value.problems == [f"{missing}: cannot read the file"]
    assert caught.value.__cause__ is not None
    assert isinstance(caught.value, LaunchwrightError)
    assert caught.value.code == "env.registry.invalid"
    assert caught.value.context == {"problems": [f"{missing}: cannot read the file"]}


def test_refuses_a_declaration_of_a_stamp_build_key(tmp_path: Path) -> None:
    assert {"LW_VERSION", "LW_RELEASE", "LW_COMMIT", "LW_BUILT_AT"} == BUILD_KEYS
    assert problems(tmp_path, DECLARED.replace("PORT", "LW_RELEASE")) == [
        "<0>: key LW_RELEASE is a build key; the build sets it, no env file"
    ]
