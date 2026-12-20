import base64
import hashlib
import hmac
import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.testing import FakeClock
from launchwright.webhooks import (
    FunctionVerifier,
    Refused,
    Verified,
    VerifiedInbound,
    hmac_sha256,
    hmac_sha256_hex,
    lw_signature,
    standard_webhooks,
    verify_inbound,
)

SECRET = "lwsec_test-secret"
NOW = 1_800_000_000
RAW = b'{ "type": "order.paid",\n  "data": { "amount": 1000, "note": "caf\\u00e9" } }'
RESERIALISED = json.dumps(json.loads(RAW), separators=(",", ":")).encode()


def code(fn: object) -> str:
    assert callable(fn)
    with pytest.raises(LaunchwrightError) as caught:
        fn()
    return caught.value.code


def lw(t: int, delivery_id: str = "d1", secret: str = SECRET) -> dict[str, str]:
    """The headers of one Lw delivery: v2 is the HMAC of "<t>.<delivery id>." and the body."""
    signed = f"{t}.{delivery_id}.".encode() + RAW
    v2 = hmac.new(secret.encode(), signed, hashlib.sha256).hexdigest()
    return {"Lw-Signature": f"t={t},v2={v2}", "Lw-Delivery": delivery_id}


def test_lw_gives_the_signed_delivery_id_as_id_and_dedupe_key() -> None:
    out = verify_inbound(RAW, lw(NOW, "del-1"), lw_signature(SECRET), now=NOW)
    assert (out.id, out.timestamp, out.dedupe_key) == ("del-1", NOW, "del-1")


def test_lw_refuses_a_replay_with_another_delivery_id() -> None:
    headers = {**lw(NOW, "del-1"), "Lw-Delivery": "del-2"}
    assert code(lambda: verify_inbound(RAW, headers, lw_signature(SECRET), now=NOW)) == (
        "webhooks.inbound.signature"
    )


def test_lw_refuses_the_old_v1_scheme() -> None:
    v1 = hmac.new(SECRET.encode(), f"{NOW}.".encode() + RAW, hashlib.sha256).hexdigest()
    headers = {"lw-signature": f"t={NOW},v1={v1}", "lw-delivery": "d1"}
    assert code(lambda: verify_inbound(RAW, headers, lw_signature(SECRET), now=NOW)) == (
        "webhooks.inbound.header"
    )


def test_lw_refuses_a_missing_or_malformed_delivery_id() -> None:
    signature = lw(NOW)["Lw-Signature"]
    for headers in ({"lw-signature": signature}, {"lw-signature": signature, "lw-delivery": "d.1"}):
        assert code(lambda h=headers: verify_inbound(RAW, h, lw_signature(SECRET), now=NOW)) == (
            "webhooks.inbound.header"
        )


def test_a_reserialised_body_fails_each_scheme() -> None:
    assert RESERIALISED != RAW
    assert verify_inbound(RAW, lw(NOW), lw_signature(SECRET), now=NOW).body == RAW
    assert code(lambda: verify_inbound(RESERIALISED, lw(NOW), lw_signature(SECRET), now=NOW)) == (
        "webhooks.inbound.signature"
    )
    gh = {"X-Hub-Signature-256": "sha256=" + hmac.new(b"s", RAW, hashlib.sha256).hexdigest()}
    verifier = hmac_sha256_hex("x-hub-signature-256", "s")
    assert verify_inbound(RAW, gh, verifier).json() == json.loads(RAW)
    assert code(lambda: verify_inbound(RESERIALISED, gh, verifier)) == "webhooks.inbound.signature"


def test_hmac_dedupe_key_is_the_signature_hash_and_the_id_is_a_label() -> None:
    sig = hmac.new(b"s", RAW, hashlib.sha256).hexdigest()
    verifier = hmac_sha256_hex("x-sig", "s", id_header="x-id")
    one = verify_inbound(RAW, {"x-sig": sig, "x-id": "evt_1"}, verifier)
    two = verify_inbound(RAW, {"x-sig": sig.upper(), "x-id": "evt_2"}, verifier)
    assert (one.id, two.id) == ("evt_1", "evt_2")
    assert one.dedupe_key == two.dedupe_key == "sha256:" + hashlib.sha256(sig.encode()).hexdigest()


def test_hmac_sha256_checks_a_base64_signature_with_an_optional_prefix() -> None:
    sig = base64.b64encode(hmac.new(b"s", RAW, hashlib.sha256).digest()).decode()
    verifier = hmac_sha256("X-Signature", "s", encoding="base64", id_header="x-id")
    assert verifier.name == "hmac-sha256-base64"
    for value in (sig, f"sha256={sig}", f" {sig} "):
        out = verify_inbound(RAW, {"X-Signature": value, "x-id": "evt_3"}, verifier)
        assert (out.id, out.dedupe_key) == (
            "evt_3",
            "sha256:" + hashlib.sha256(sig.encode()).hexdigest(),
        )


def test_hmac_sha256_refuses_base64_in_another_case_or_in_hex() -> None:
    mac = hmac.new(b"s", RAW, hashlib.sha256)
    verifier = hmac_sha256("x-signature", "s", encoding="base64")
    for value in (base64.b64encode(mac.digest()).decode().lower(), mac.hexdigest()):
        assert code(lambda v=value: verify_inbound(RAW, {"x-signature": v}, verifier)) == (
            "webhooks.inbound.signature"
        )
    assert code(lambda: verify_inbound(RAW, {}, verifier)) == "webhooks.inbound.header"


def test_hmac_sha256_checks_hex_by_default_and_refuses_an_empty_secret() -> None:
    sig = hmac.new(b"s", RAW, hashlib.sha256).hexdigest()
    verifier = hmac_sha256("x-sig", "s")
    assert verifier.name == "hmac-sha256-hex"
    out = verify_inbound(RAW, {"x-sig": f"sha256={sig.upper()}"}, verifier)
    hex_only = verify_inbound(RAW, {"x-sig": sig}, hmac_sha256_hex("x-sig", "s"))
    assert out.dedupe_key == hex_only.dedupe_key
    assert code(lambda: hmac_sha256("x-sig", "", encoding="base64")) == "webhooks.inbound.secret"


def test_a_string_or_a_parsed_object_is_refused() -> None:
    for wrong in (RAW.decode(), json.loads(RAW)):
        assert code(lambda w=wrong: verify_inbound(w, lw(NOW), lw_signature(SECRET), now=NOW)) == (
            "webhooks.inbound.body"
        )


def test_lw_tolerance_before_and_after_now() -> None:
    assert verify_inbound(RAW, lw(NOW - 299), lw_signature(SECRET), now=NOW).timestamp == NOW - 299
    for t in (NOW - 301, NOW + 301):
        assert code(lambda t=t: verify_inbound(RAW, lw(t), lw_signature(SECRET), now=NOW)) == (
            "webhooks.inbound.timestamp"
        )
    assert code(lambda: verify_inbound(RAW, lw(NOW - 50), lw_signature(SECRET, 30), now=NOW)) == (
        "webhooks.inbound.timestamp"
    )


def test_lw_now_takes_a_datetime() -> None:
    when = datetime.fromtimestamp(NOW, tz=UTC)
    assert verify_inbound(RAW, lw(NOW), lw_signature(SECRET), now=when).timestamp == NOW


async def test_checks_on_the_time_of_the_clock_without_now() -> None:
    clock = FakeClock()
    start = int(clock.timestamp())
    headers = lw(start)
    assert verify_inbound(RAW, headers, lw_signature(SECRET), clock=clock).timestamp == start
    await clock.advance(301)
    assert code(lambda: verify_inbound(RAW, headers, lw_signature(SECRET), clock=clock)) == (
        "webhooks.inbound.timestamp"
    )


def test_lw_refuses_a_timestamp_the_signature_does_not_cover() -> None:
    headers = lw(NOW - 1000)
    headers["Lw-Signature"] = headers["Lw-Signature"].replace(f"t={NOW - 1000}", f"t={NOW}")
    assert code(lambda: verify_inbound(RAW, headers, lw_signature(SECRET), now=NOW)) == (
        "webhooks.inbound.signature"
    )


def test_lw_header_errors() -> None:
    verifier = lw_signature(SECRET)
    assert code(lambda: verify_inbound(RAW, {}, verifier, now=NOW)) == "webhooks.inbound.header"
    no_v2 = {"lw-signature": f"t={NOW}", "lw-delivery": "d1"}
    assert code(lambda: verify_inbound(RAW, no_v2, verifier, now=NOW)) == "webhooks.inbound.header"
    word = {"lw-signature": "t=soon,v2=00", "lw-delivery": "d1"}
    assert (
        code(lambda: verify_inbound(RAW, word, verifier, now=NOW)) == "webhooks.inbound.timestamp"
    )


def test_an_error_holds_no_secret_and_no_signature() -> None:
    headers = lw(NOW, secret="lwsec_other")
    sig = headers["Lw-Signature"].split("v2=")[1]
    with pytest.raises(LaunchwrightError) as caught:
        verify_inbound(RAW, headers, lw_signature(SECRET), now=NOW)
    text = f"{caught.value} {caught.value.context}"
    assert SECRET not in text
    assert sig not in text


def test_standard_webhooks_secret_errors() -> None:
    assert code(lambda: standard_webhooks("whsec_")) == "webhooks.inbound.secret"
    assert code(lambda: standard_webhooks("whsec_abc")) == "webhooks.inbound.secret"


def test_standard_webhooks_tolerance() -> None:
    secret = "whsec_" + base64.b64encode(bytes([3] * 24)).decode()
    key = base64.b64decode(secret[6:])
    ts = NOW - 400
    sig = base64.b64encode(
        hmac.new(key, f"m1.{ts}.".encode() + RAW, hashlib.sha256).digest()
    ).decode()
    headers = {"webhook-id": "m1", "webhook-timestamp": str(ts), "webhook-signature": f"v1,{sig}"}
    assert code(lambda: verify_inbound(RAW, headers, standard_webhooks(secret), now=NOW)) == (
        "webhooks.inbound.timestamp"
    )
    out = verify_inbound(RAW, headers, standard_webhooks(secret, 500), now=NOW)
    assert (out.id, out.dedupe_key) == ("m1", "m1")


def test_a_project_verifier() -> None:
    verifier = FunctionVerifier("always", lambda body, headers, now: Verified(id=headers["x-id"]))
    out = verify_inbound(b"{}", {"X-Id": "a1"}, verifier)
    assert isinstance(out, VerifiedInbound)
    assert (out.id, out.dedupe_key) == ("a1", None)


DRIFT = Path(__file__).parents[6] / "contracts" / "drift" / "standard-webhooks.json"
VECTORS: dict[str, Any] = json.loads(DRIFT.read_text(encoding="utf-8"))
MESSAGE: dict[str, Any] = VECTORS["message"]


def verify_vector(secret: str, ts: str, signature: str) -> Verified | Refused:
    verifier = standard_webhooks(secret, MESSAGE["toleranceSec"])
    headers = {"webhook-id": MESSAGE["id"], "webhook-timestamp": ts, "webhook-signature": signature}
    return verifier.verify(MESSAGE["body"].encode(), headers, MESSAGE["nowSec"])


def test_gives_each_signed_timestamp_the_outcome_that_ts_gives() -> None:
    cases = VECTORS["timestamps"]
    outcomes = [verify_vector(MESSAGE["secret"], c["ts"], c["signature"]) for c in cases]
    got = [
        {"timestamp": o.timestamp} if isinstance(o, Verified) else {"reason": o.reason}
        for o in outcomes
    ]
    want = [
        {"reason": c["reason"]} if "reason" in c else {"timestamp": c["timestamp"]} for c in cases
    ]
    assert got == want


def test_accepts_or_refuses_each_whsec_secret_as_ts_does() -> None:
    def outcome(secret: str) -> bool | str:
        try:
            out = verify_vector(secret, str(MESSAGE["nowSec"]), VECTORS["secretSignature"])
        except LaunchwrightError as error:
            return error.code
        return isinstance(out, Verified)

    cases = VECTORS["secrets"]
    assert [outcome(c["secret"]) for c in cases] == [c.get("code", True) for c in cases]
