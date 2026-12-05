"""The models of ``meta.json``, an answer and ``run.json``.

They mirror the zod schemas of the TS module, field for field and rule for rule, and both
runtimes pass the golden cases of ``modules/lab/fixtures/golden/``. A field that is left out is
None here. A field that is present and null is refused, as in TS.
"""

import re
from typing import Annotated, Any, Literal

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictFloat,
    StrictInt,
    StrictStr,
    StringConstraints,
    TypeAdapter,
    model_validator,
)
from pydantic.alias_generators import to_camel

SLUG_PATTERN = r"^[a-z0-9]+(-[a-z0-9]+)*$"
SLUG_MAX = 48
SLUG_DATE = re.compile(r"(?:^|-)(?:[0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{8})(?:-|$)")
ISO_TIME_PATTERN = r"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,9})?Z$"
SHA256_PATTERN = r"^[0-9a-f]{64}$"
REL_PATH_PATTERN = r"^[A-Za-z0-9_-][A-Za-z0-9_.-]*(/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$"
PERSON_PATTERN = r"^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$"
ITEM_PATTERN = r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$"
RUN_ID_PATTERN = r"^[0-9]{8}-[0-9]{4}([0-9]{2})?-[0-9a-f]{7,40}$"
COMMIT_PATTERN = r"^[0-9a-f]{7,40}$"

EXPERIMENT_TYPES = ("ui", "data", "model", "review")
STATUSES = ("open", "picked", "shipped", "dropped")
ANSWER_KINDS = ("choice", "pair", "label", "rating")


def _no_date(value: str) -> str:
    if SLUG_DATE.search(value):
        raise ValueError(
            "a slug holds no date: the list orders experiments by their last git change"
        )
    return value


def _two_lines(value: str) -> str:
    if len(value.split("\n")) > 2:
        raise ValueError("a caption has two lines at most")
    return value


Text = Annotated[StrictStr, StringConstraints(pattern=r"\S")]
Name = Annotated[StrictStr, StringConstraints(min_length=1)]
Label = Annotated[StrictStr, StringConstraints(min_length=1, max_length=64)]
VariantId = Annotated[StrictStr, StringConstraints(max_length=SLUG_MAX, pattern=SLUG_PATTERN)]
Slug = Annotated[VariantId, AfterValidator(_no_date)]
RelPath = Annotated[StrictStr, StringConstraints(pattern=REL_PATH_PATTERN)]
IsoTime = Annotated[StrictStr, StringConstraints(pattern=ISO_TIME_PATTERN)]
Sha256 = Annotated[StrictStr, StringConstraints(pattern=SHA256_PATTERN)]
RunId = Annotated[StrictStr, StringConstraints(pattern=RUN_ID_PATTERN)]
Usd = Annotated[StrictFloat, Field(ge=0)]
PositiveInt = Annotated[StrictInt, Field(ge=1)]


class LabModel(BaseModel):
    """Unknown fields fail, keys are camel case, and an explicit null fails."""

    model_config = ConfigDict(extra="forbid", alias_generator=to_camel)

    @model_validator(mode="before")
    @classmethod
    def _no_null(cls, data: Any) -> Any:
        if isinstance(data, dict):
            nulls = sorted(str(key) for key, value in data.items() if value is None)
            if nulls:
                raise ValueError(f"{nulls[0]} is null; leave the field out")
        return data


class Variant(LabModel):
    id: VariantId
    name: Text
    caption: Annotated[StrictStr, AfterValidator(_two_lines)] | None = None


class Ask(LabModel):
    kind: Literal["choice", "pair", "label", "rating"]
    question: Text
    labels: Annotated[list[Label], Field(min_length=1)] | None = None
    blind: StrictBool | None = None


class UiSettings(LabModel):
    devices: list[Name] | None = None
    platforms: list[Literal["web", "telegram", "pwa"]] | None = None
    states: list[Name] | None = None


class Chart(LabModel):
    kind: Literal["bar", "line"]
    x: Name
    y: Name


class Custom(LabModel):
    page: RelPath
    reason: Text


class Extend(LabModel):
    reason: Text
    tab: Text | None = None


class LabMeta(LabModel):
    """``lab/<slug>/meta.json``."""

    title: Text
    type: Literal["ui", "data", "model", "review"]
    status: Literal["open", "picked", "shipped", "dropped"]
    question: Text
    variants: Annotated[list[Variant], Field(min_length=1)] | None = None
    ask: Ask | None = None
    spec: RelPath | None = None
    follows: Slug | None = None
    picked: Annotated[list[VariantId], Field(min_length=1)] | None = None
    note: StrictStr | None = None
    ref: Text | None = None
    reason: Text | None = None
    abtest: Text | None = None
    ui: UiSettings | None = None
    scorer: Literal["exact", "judge", "script"] | None = None
    charts: list[Chart] | None = None
    custom: Custom | None = None
    extend: Extend | None = None

    @model_validator(mode="after")
    def _rules(self) -> "LabMeta":
        failures = meta_rule_failures(self)
        if failures:
            raise ValueError("; ".join(f"{path}: {message}" for path, message in failures))
        return self


def meta_rule_failures(meta: LabMeta) -> list[tuple[str, str]]:
    """The rules across fields, each as a path and a message, in the order of the TS check."""
    out: list[tuple[str, str]] = []
    if meta.status in ("picked", "shipped") and not meta.picked:
        out.append(("picked", f"status {meta.status} needs picked"))
    if meta.status == "shipped" and not meta.ref:
        out.append(("ref", "status shipped needs ref"))
    if meta.status == "dropped" and not meta.reason:
        out.append(("reason", "status dropped needs reason"))
    if meta.variants is None and meta.type != "ui":
        out.append(("variants", f"type {meta.type} needs variants"))
    if meta.type == "review" and meta.ask is None:
        out.append(("ask", "type review needs ask"))
    if meta.type == "model" and meta.scorer is None:
        out.append(("scorer", "type model needs scorer"))
    if meta.ask is not None and meta.ask.labels is not None and meta.ask.kind != "label":
        out.append(("ask.labels", "labels need ask kind label"))
    ids = [variant.id for variant in meta.variants or []]
    twice = [vid for index, vid in enumerate(ids) if ids.index(vid) != index]
    if twice:
        out.append(("variants", f"variant id {twice[0]} is listed twice"))
    unknown = [vid for vid in meta.picked or [] if vid not in ids] if meta.variants else []
    if unknown:
        out.append(("picked", f"picked names unknown variant {', '.join(unknown)}"))
    return out


class _Answer(LabModel):
    item: Annotated[StrictStr, StringConstraints(pattern=ITEM_PATTERN)]
    note: Annotated[StrictStr, StringConstraints(max_length=2000)] | None = None
    person: Annotated[StrictStr, StringConstraints(pattern=PERSON_PATTERN)]


class ChoiceInput(_Answer):
    kind: Literal["choice"]
    value: VariantId


class PairInput(_Answer):
    kind: Literal["pair"]
    value: Literal["a", "b", "tie"]


class LabelInput(_Answer):
    kind: Literal["label"]
    value: Label


class RatingInput(_Answer):
    kind: Literal["rating"]
    value: Annotated[StrictInt, Field(ge=1, le=5)]


class _Stored(LabModel):
    at: IsoTime
    files: dict[Name, Sha256]


class ChoiceRecord(ChoiceInput, _Stored):
    pass


class PairRecord(PairInput, _Stored):
    pass


class LabelRecord(LabelInput, _Stored):
    pass


class RatingRecord(RatingInput, _Stored):
    pass


AnswerInput = Annotated[
    ChoiceInput | PairInput | LabelInput | RatingInput, Field(discriminator="kind")
]
AnswerRecord = Annotated[
    ChoiceRecord | PairRecord | LabelRecord | RatingRecord, Field(discriminator="kind")
]
ANSWER_INPUT: TypeAdapter[AnswerInput] = TypeAdapter(AnswerInput)
ANSWER_RECORD: TypeAdapter[AnswerRecord] = TypeAdapter(AnswerRecord)


class RunFlags(LabModel):
    allow_network: StrictBool | None = None
    rent: StrictBool | None = None
    max_usd: Usd | None = None
    concurrency: Annotated[list[PositiveInt], Field(min_length=1)] | None = None
    baseline: RunId | None = None


class Regression(LabModel):
    case: Name
    variant: VariantId


class Baseline(LabModel):
    run_id: RunId
    regressed: list[Regression]


class RunResult(LabModel):
    #: The metrics of each variant by name. None is a metric with no value.
    variants: dict[VariantId, dict[Name, StrictFloat | None]]
    total_usd: Usd
    baseline: Baseline | None = None


class RunRecord(LabModel):
    """``lab/<slug>/runs/<run id>/run.json``."""

    id: RunId
    commit: Annotated[StrictStr, StringConstraints(pattern=COMMIT_PATTERN)]
    started_at: IsoTime
    finished_at: IsoTime | None = None
    variants: Annotated[list[VariantId], Field(min_length=1)]
    inputs: dict[Name, Sha256]
    flags: RunFlags
    result: RunResult

    @model_validator(mode="after")
    def _known_variants(self) -> "RunRecord":
        unknown = [vid for vid in self.result.variants if vid not in self.variants]
        if unknown:
            raise ValueError(f"result names unknown variant {', '.join(unknown)}")
        return self
