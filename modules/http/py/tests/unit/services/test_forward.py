import base64
import json
from pathlib import Path
from typing import Any

import pytest
from launchwright.http import FORWARD_KEY_MIN, ForwardActor, HttpError, sign_actor, verify_actor
from launchwright.kernel import LaunchwrightError

FIXTURES = Path(__file__).resolve().parents[4] / "fixtures"
VECTOR = json.loads((FIXTURES / "golden/forward/actor-signature.json").read_text())
KEY: str = VECTOR["key"]
AT: int = VECTOR["t"]
TARGET: str = VECTOR["path"]
ACTOR: str = VECTOR["cases"][0]["header"]
SIGNATURE: str = VECTOR["cases"][0]["signature"]


def encode(data: object) -> str:
    return base64.urlsafe_b64encode(json.dumps(data).encode()).decode().rstrip("=")


def refusal(actor: str | None, signature: str | None, now: float = AT) -> str:
    with pytest.raises(HttpError) as caught:
        verify_actor(KEY, "POST", TARGET, actor, signature, now)
    assert caught.value.status == 401
    return caught.value.code


def test_signs_each_actor_as_the_shared_vector() -> None:
    for case in VECTOR["cases"]:
        assert sign_actor(KEY, "post", TARGET, case["header"], AT) == case["signature"]


def test_refuses_a_key_shorter_than_the_minimum() -> None:
    short = KEY[: FORWARD_KEY_MIN - 1]
    with pytest.raises(LaunchwrightError) as signing:
        sign_actor(short, "POST", TARGET, ACTOR, AT)
    with pytest.raises(LaunchwrightError) as verifying:
        verify_actor(short, "POST", TARGET, ACTOR, SIGNATURE, AT)
    assert (signing.value.code, verifying.value.code) == ("http.forward.key", "http.forward.key")


def test_accepts_an_actor_with_no_session() -> None:
    actor = encode({"userId": "key-7", "sessionId": None, "tenantId": "t1"})
    signature = sign_actor(KEY, "POST", TARGET, actor, AT)
    assert verify_actor(KEY, "POST", TARGET, actor, signature, AT) == ForwardActor(
        user_id="key-7", session_id=None, tenant_id="t1"
    )


def test_accepts_a_signed_actor_within_thirty_seconds() -> None:
    actor = verify_actor(KEY, "POST", TARGET, ACTOR, SIGNATURE, AT + 30)
    assert actor == ForwardActor(user_id="u1", session_id="s1", tenant_id="t1")


def test_refuses_a_signature_older_or_newer_than_thirty_seconds() -> None:
    assert refusal(ACTOR, SIGNATURE, AT + 31) == "http.actor.expired"
    assert refusal(ACTOR, SIGNATURE, AT - 31) == "http.actor.expired"


def test_refuses_a_request_with_no_actor_or_no_signature() -> None:
    assert refusal(None, SIGNATURE) == "http.actor.missing"
    assert refusal(ACTOR, None) == "http.actor.missing"


def test_refuses_an_actor_that_the_signature_does_not_cover() -> None:
    forged = encode({"userId": "admin", "sessionId": "s1", "tenantId": "t1"})
    assert refusal(forged, SIGNATURE) == "http.actor.signature"


def test_refuses_a_signature_over_another_path_or_method() -> None:
    other_path = sign_actor(KEY, "POST", "/api/reports?x=2", ACTOR, AT)
    other_method = sign_actor(KEY, "GET", TARGET, ACTOR, AT)
    assert refusal(ACTOR, other_path) == "http.actor.signature"
    assert refusal(ACTOR, other_method) == "http.actor.signature"


def test_refuses_a_signature_with_another_key_or_layout() -> None:
    other_key = sign_actor("another-key-of-thirty-two-chars!", "POST", TARGET, ACTOR, AT)
    assert refusal(ACTOR, other_key) == "http.actor.signature"
    assert refusal(ACTOR, SIGNATURE.upper()) == "http.actor.signature"
    assert refusal(ACTOR, f"v1={SIGNATURE.split('v1=')[1]},t={AT}") == "http.actor.signature"


def test_refuses_a_signed_actor_that_is_not_the_json_shape() -> None:
    for actor in (
        encode({"sessionId": "s1"}),
        encode(["u1", "s1"]),
        encode({"userId": "u1", "sessionId": "s1", "tenantId": 7}),
        encode({"userId": "u1", "sessionId": 7, "tenantId": None}),
        encode({"userId": "u1", "sessionId": "", "tenantId": None}),
        "bm90IGpzb24",
        "a+b/",
    ):
        assert refusal(actor, sign_actor(KEY, "POST", TARGET, actor, AT)) == "http.actor.invalid"


def test_accepts_an_actor_with_no_tenant() -> None:
    actor = encode({"userId": "u1", "sessionId": "s1", "tenantId": None})
    signature = sign_actor(KEY, "POST", TARGET, actor, AT)
    assert verify_actor(KEY, "POST", TARGET, actor, signature, AT).tenant_id is None


@pytest.mark.parametrize("case", VECTOR["viaCases"], ids=lambda case: case["name"])
def test_gives_the_via_and_the_scopes_of_the_shared_vector(case: dict[str, Any]) -> None:
    data = case["actor"]
    scopes = data.get("scopes")
    expected = ForwardActor(
        user_id=data["userId"],
        session_id=data["sessionId"],
        tenant_id=data["tenantId"],
        via=data["via"],
        scopes=None if scopes is None else tuple(scopes),
    )
    assert verify_actor(KEY, "POST", TARGET, case["header"], case["signature"], AT) == expected


def test_signs_an_actor_with_scopes_under_v2() -> None:
    case = VECTOR["viaCases"][1]
    assert sign_actor(KEY, "POST", TARGET, case["header"], AT, version="v2") == case["signature"]


def test_refuses_an_actor_with_scopes_under_a_v1_signature() -> None:
    header = VECTOR["viaCases"][1]["header"]
    assert refusal(header, sign_actor(KEY, "POST", TARGET, header, AT)) == "http.actor.invalid"


def test_refuses_a_v2_signature_relabelled_as_v1() -> None:
    case = VECTOR["viaCases"][1]
    relabelled = case["signature"].replace(",v2=", ",v1=")
    assert refusal(case["header"], relabelled) == "http.actor.invalid"


def test_refuses_scopes_or_a_via_that_are_not_the_json_shape() -> None:
    base = {"userId": "u1", "sessionId": None, "tenantId": None, "via": "api-key"}
    for actor in (
        encode({**base, "scopes": "reports.read"}),
        encode({**base, "scopes": ["reports.read", 7]}),
        encode({**base, "scopes": [""]}),
        encode({**base, "via": 7, "scopes": []}),
    ):
        signature = sign_actor(KEY, "POST", TARGET, actor, AT, version="v2")
        assert refusal(actor, signature) == "http.actor.invalid"
