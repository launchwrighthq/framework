"""The provider options: the merge order per profile and the OMIT value."""

from launchwright.llm import DriverProfile
from launchwright.llm.services.types import OMIT, merged_options, without_omit


def test_merges_profile_then_call_then_profile_options() -> None:
    profile = DriverProfile("main", provider_options={"openai": {"a": 1, "b": 1, "c": 1}})
    merged = merged_options(
        profile,
        {"openai": {"b": 2, "c": 2}, "gemini": {"z": 9}},
        "openai",
        {"main": {"c": 3}, "other": {"a": 4}},
    )
    assert merged == {"a": 1, "b": 2, "c": 3}


def test_removes_every_omit_value_at_any_depth() -> None:
    body = {"a": OMIT, "b": {"c": OMIT, "d": [OMIT, {"e": OMIT, "f": 1}]}, "g": None}
    assert without_omit(body) == {"b": {"d": [{"f": 1}]}, "g": None}


def test_gives_the_omit_value_and_profile_options_from_the_package_root() -> None:
    import launchwright.llm as root
    from launchwright.llm.services import types

    assert (root.OMIT, root.ProfileOptions) == (OMIT, types.ProfileOptions)
    assert {"OMIT", "ProfileOptions"} <= set(root.__all__)
