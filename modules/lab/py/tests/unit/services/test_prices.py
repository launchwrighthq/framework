import pytest
from launchwright.lab.services.prices import call_usd, fixed_price, is_local
from launchwright.llm import Profile, Usage


@pytest.mark.parametrize(
    ("driver", "base_url", "local"),
    [
        ("fake", None, True),
        ("llama-cpp", None, True),
        ("openai-compatible", "http://127.0.0.1:8080/v1", True),
        ("openai-compatible", "https://api.groq.com/openai/v1", False),
        ("openai", None, False),
    ],
)
def test_tells_a_local_profile_from_a_remote_one(
    driver: str, base_url: str | None, local: bool
) -> None:
    assert is_local(Profile(name="p", driver=driver, base_url=base_url)) is local


def test_prices_a_call_by_the_variant_price() -> None:
    price = fixed_price("openai", "m", in_per_1m=2, out_per_1m=10)
    assert call_usd(price, Usage(1_000_000, 100_000), local=False) == 3.0


def test_gives_an_unknown_cost_without_a_price_or_a_token_count() -> None:
    price = fixed_price("openai", "m", in_per_1m=2, out_per_1m=10)
    assert call_usd(None, Usage(10, 10), local=False) is None
    assert call_usd(price, Usage(), local=False) is None
    assert call_usd(None, Usage(), local=True) == 0
