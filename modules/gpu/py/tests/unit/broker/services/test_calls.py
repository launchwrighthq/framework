"""The call request, its digest and its object references."""

from __future__ import annotations

import pytest
from launchwright.gpu.broker import CallRequest, ObjectRef
from launchwright.kernel import LaunchwrightError
from pydantic import ValidationError

REF = ObjectRef(key="uploads/a.wav", sha256="a" * 64, size=10)
OTHER = ObjectRef(key="uploads/b.wav", sha256="b" * 64, size=10)


def test_gives_one_digest_for_params_in_any_order() -> None:
    first = CallRequest(service="speech.transcribe", inputs=(REF,), params={"a": 1, "b": 2})
    second = CallRequest(service="speech.transcribe", inputs=(REF,), params={"b": 2, "a": 1})
    assert first.digest == second.digest


@pytest.mark.parametrize(
    "change",
    [
        {"version": "2"},
        {"inputs": (OTHER,)},
        {"inputs": (OTHER, REF)},
        {"params": {"a": 2, "b": 2}},
        {"service": "speech.align"},
    ],
    ids=["version", "input", "input order", "params", "service"],
)
def test_gives_another_digest_for_another_request(change: dict[str, object]) -> None:
    base = CallRequest(
        service="speech.transcribe", inputs=(REF, OTHER), params={"a": 1, "b": 2}
    )
    assert base.model_copy(update=change).digest != base.digest


def test_refuses_params_that_are_not_json() -> None:
    request = CallRequest(service="speech.transcribe", params={"x": float("nan")})
    with pytest.raises(LaunchwrightError) as info:
        _ = request.digest
    assert info.value.code == "gpu.call.input_invalid"


@pytest.mark.parametrize(
    "key",
    ["../etc/passwd", "/abs/key", "a//b", "a/./b", "a b"],
    ids=["parent", "absolute", "empty segment", "dot segment", "space"],
)
def test_refuses_an_unsafe_object_key(key: str) -> None:
    with pytest.raises(ValidationError):
        ObjectRef(key=key, sha256="a" * 64, size=1)


def test_refuses_a_service_that_is_not_a_job_kind() -> None:
    with pytest.raises(ValidationError):
        CallRequest(service="transcribe")
