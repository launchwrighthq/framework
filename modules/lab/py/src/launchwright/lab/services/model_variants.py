"""``variants.json`` and ``cases.jsonl`` of a model experiment, and the chat request of a case."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Literal

from launchwright.kernel import LaunchwrightError
from launchwright.llm import ChatRequest, UserMessage
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError

from .files import read_json, read_jsonl
from .models import VariantId


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class VariantPrice(_Strict):
    """USD per one million tokens. It replaces the llm price table for the variant."""

    in_per_1m: float = Field(ge=0)
    out_per_1m: float = Field(ge=0)


class VariantParams(_Strict):
    temperature: float | None = None
    max_tokens: int | None = Field(default=None, gt=0)
    thinking: Literal["auto", "on", "off"] | None = None
    effort: Literal["low", "medium", "high", "xhigh", "max"] | None = None


class ModelVariant(_Strict):
    """One variant: an llm profile, a model of it, a system prompt and its settings."""

    id: VariantId
    profile: str | None = Field(default=None, min_length=1)
    model: str | None = Field(default=None, min_length=1)
    prompt: str | None = None
    params: VariantParams = VariantParams()
    price: VariantPrice | None = None
    shape: str | None = Field(default=None, min_length=1)

    @property
    def chain(self) -> str | None:
        """The llm chain of the variant: its profile, with its model when it names one."""
        if self.profile is None:
            return None
        return f"{self.profile}:[{self.model}]" if self.model else self.profile


class Case(_Strict):
    id: str = Field(min_length=1)
    input: Any
    expected: Any = None


def load_variants(folder: Path, ids: list[str]) -> list[ModelVariant]:
    """The variants of ``variants.json`` in the order of ``ids``. A missing id names the id."""
    try:
        listed = TypeAdapter(list[ModelVariant]).validate_python(
            read_json(folder / "variants.json")
        )
    except ValidationError as error:
        raise LaunchwrightError(
            "lab.variants.invalid", f"{folder / 'variants.json'} is not a variant list: {error}"
        ) from error
    by_id = {v.id: v for v in listed}
    missing = [i for i in ids if i not in by_id]
    if missing:
        raise LaunchwrightError(
            "lab.variants.invalid",
            f"variants.json has no entry for variant {', '.join(missing)} of meta.json",
        )
    for v in by_id.values():
        if v.model and not v.profile:
            raise LaunchwrightError(
                "lab.variants.invalid", f"variant {v.id} names a model without a profile"
            )
    return [by_id[i] for i in ids]


def load_cases(folder: Path) -> list[Case]:
    """The cases of ``cases.jsonl``. An id that is listed twice fails."""
    try:
        cases = [Case.model_validate(row) for row in read_jsonl(folder / "cases.jsonl")]
    except ValidationError as error:
        raise LaunchwrightError(
            "lab.cases.invalid", f"{folder / 'cases.jsonl'} holds a bad case: {error}"
        ) from error
    ids = [c.id for c in cases]
    twice = sorted({i for i in ids if ids.count(i) > 1})
    if twice:
        raise LaunchwrightError("lab.cases.invalid", f"case id {twice[0]} is listed twice")
    return cases


def as_text(value: Any) -> str:
    return value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)


def chat_request(variant: ModelVariant, case: Case) -> ChatRequest:
    """The default task: one chat call with the prompt as system and the case input as user."""
    p = variant.params
    return ChatRequest(
        messages=[UserMessage(as_text(case.input))],
        system=variant.prompt,
        max_tokens=p.max_tokens,
        temperature=p.temperature,
        thinking=p.thinking,
        effort=p.effort,
    )
