"""The cost gates of a run. Every refusal comes before the first call and names its payer."""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime

from launchwright.kernel import LaunchwrightError
from launchwright.llm import LlmManager, Price, Profile, Usage

from .flags import RunFlags
from .model_variants import VariantPrice
from .prices import call_usd, fixed_price, is_local

#: The answer length that a dry run assumes for a call whose variant sets no ``max_tokens``.
DRY_RUN_OUT_TOKENS = 256


@dataclass(frozen=True)
class Payer:
    """One source of calls in a run: a variant, or the judge of the run."""

    name: str
    profile: Profile | None
    model: str | None
    shape: str | None
    price: Price | None

    @property
    def network(self) -> bool:
        return self.profile is not None and not is_local(self.profile)

    @property
    def paid(self) -> bool:
        return self.network or self.shape is not None

    def usd(self, usage: Usage) -> float | None:
        return call_usd(self.price, usage, local=not self.paid)


async def payer_of(
    name: str,
    manager: LlmManager | None,
    *,
    profile: str | None,
    model: str | None = None,
    shape: str | None = None,
    price: VariantPrice | None = None,
    at: datetime,
) -> Payer:
    """The payer of a profile. The price is the variant price, else the llm price table."""
    found = None
    if profile is not None:
        found = manager.profiles.get(profile) if manager is not None else None
        if found is None:
            raise LaunchwrightError(
                "lab.profile.unknown", f"{name} names llm profile {profile}, which is not set"
            )
    model = model or (found.default_model if found else None)
    driver = found.driver if found else "shape"
    if price is not None:
        fixed = fixed_price(driver, model or "*", price.in_per_1m, price.out_per_1m)
        return Payer(name, found, model, shape, fixed)
    table = None
    if found is not None and not is_local(found) and model and manager and manager.prices:
        try:
            table = await manager.prices(found.driver, model, at)
        except Exception as error:
            raise LaunchwrightError(
                "lab.price.lookup", f"{name}: the llm price lookup of {found.driver} {model} failed"
            ) from error
    return Payer(name, found, model, shape, table)


def gate_failures(payers: list[Payer], flags: RunFlags) -> list[str]:
    """One line per refusal of the cost gates. An empty list lets the run start."""
    out: list[str] = []
    for p in payers:
        if p.network and not flags.allow_network and p.profile is not None:
            out.append(
                f"{p.name} calls profile {p.profile.name} (driver {p.profile.driver})"
                " outside this machine: pass --allow-network"
            )
        if p.shape is not None and not flags.rent:
            out.append(f"{p.name} rents shape {p.shape}: pass --rent")
        if p.paid and p.price is None:
            what = f"{p.profile.driver} {p.model}" if p.profile else f"shape {p.shape}"
            out.append(
                f"{p.name} has no price: add price to variants.json, or a row for {what} to the"
                " llm price table"
            )
    if any(p.paid for p in payers) and flags.max_usd is None:
        out.append("this run can spend money: pass --max-usd <n>")
    return out


def tokens_of(text: str) -> int:
    """A token count estimate: four characters per token."""
    return max(1, math.ceil(len(text) / 4))


def estimate_usd(payer: Payer, tokens_in: int, tokens_out: int) -> float | None:
    """The estimated USD of calls with these token totals. None when the price is unknown."""
    return payer.usd(Usage(tokens_in, tokens_out))
