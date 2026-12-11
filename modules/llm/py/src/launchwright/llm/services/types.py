"""Types that every LLM driver kind and the service share."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any, Final, final

type ProviderOptions = Mapping[str, Mapping[str, Any]]
"""Provider-only options, keyed by driver name (the AI SDK ``providerOptions`` model)."""
type ProfileOptions = Mapping[str, Mapping[str, Any]]
"""Provider-only options of one request, keyed by profile name."""
type ProviderMetadata = dict[str, dict[str, Any]]
"""Provider-only data in a result, keyed by driver name."""


@dataclass
class Usage:
    """Token counts of one call, with the same meaning in every driver.

    ``input_tokens`` leaves out the tokens that the cache served; ``output_tokens`` includes the
    thinking tokens; ``thinking_tokens`` is the part of the output spent on thinking. A count that
    the provider does not give is None, never 0.
    """

    input_tokens: int | None = None
    output_tokens: int | None = None
    cache_read_tokens: int | None = None
    cache_write_tokens: int | None = None
    thinking_tokens: int | None = None
    cache_write_1h_tokens: int | None = None
    """The part of ``cache_write_tokens`` written with a 1-hour lifetime."""


@dataclass
class DriverProfile:
    """The settings of one profile that a driver reads.

    ``transport`` is an ``httpx.AsyncBaseTransport`` for the httpx drivers and ``sdk_transport`` an
    ``httpx2`` transport for the Anthropic SDK. Tests pass a fixture replay; production leaves
    both None.
    """

    name: str
    timeout_ms: int = 60_000
    base_url: str | None = None
    max_tokens: int | None = None
    binds_schema: bool = True
    always_thinks: bool = False
    no_temperature: bool = False
    no_forced_tool: bool | None = None
    no_disabled_thinking: bool | None = None
    provider_options: ProviderOptions = field(default_factory=dict)
    transport: Any = None
    sdk_transport: Any = None


@final
class _Omit:
    """The type of ``OMIT``. It has one instance."""

    def __repr__(self) -> str:
        return "OMIT"


OMIT: Final = _Omit()
"""An option value that removes its key from the provider body, at any depth."""


def merged_options(
    profile: DriverProfile,
    call_options: ProviderOptions,
    driver: str,
    profile_options: ProfileOptions | None = None,
) -> dict[str, Any]:
    """The provider options of ``driver``: the profile ones, then the call ones, then the call
    options of the profile name. A value can be ``OMIT``, which ``without_omit`` removes."""
    return {
        **profile.provider_options.get(driver, {}),
        **call_options.get(driver, {}),
        **(profile_options or {}).get(profile.name, {}),
    }


def without_omit(value: Any) -> Any:
    """A copy of a body with each ``OMIT`` key and list item removed, at any depth."""
    if isinstance(value, Mapping):
        return {k: without_omit(v) for k, v in value.items() if v is not OMIT}
    if isinstance(value, list | tuple):
        return [without_omit(v) for v in value if v is not OMIT]
    return value
