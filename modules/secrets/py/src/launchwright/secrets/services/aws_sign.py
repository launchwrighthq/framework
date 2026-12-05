"""AWS Signature Version 4 for one request (the AWS SigV4 signing process)."""

from __future__ import annotations

import hashlib
import hmac
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from urllib.parse import quote

ALGORITHM = "AWS4-HMAC-SHA256"


@dataclass(frozen=True)
class AwsCredentials:
    """One set of AWS credentials. ``expiration`` is None for long-lived keys."""

    access_key_id: str
    secret_access_key: str
    session_token: str | None = None
    expiration: datetime | None = None


@dataclass(frozen=True)
class SignTarget:
    """What a signature covers besides the request: the region, the service and the time."""

    region: str
    service: str
    amz_date: str
    """``YYYYMMDDTHHMMSSZ`` in UTC. The request must send it as ``x-amz-date``."""


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _hmac(key: bytes, text: str) -> bytes:
    return hmac.new(key, text.encode(), hashlib.sha256).digest()


def _canonical_query(query: str) -> str:
    pairs = [p.split("=", 1) if "=" in p else [p, ""] for p in query.split("&") if p]
    encoded = sorted((quote(k, safe="-_.~"), quote(v, safe="-_.~")) for k, v in pairs)
    return "&".join(f"{k}={v}" for k, v in encoded)


def authorization(
    method: str,
    path: str,
    query: str,
    headers: Mapping[str, str],
    body: bytes,
    creds: AwsCredentials,
    target: SignTarget,
) -> str:
    """The ``Authorization`` header value. ``headers`` are the signed headers, ``host`` included."""
    names = sorted(k.lower() for k in headers)
    values = {k.lower(): " ".join(v.strip().split()) for k, v in headers.items()}
    canonical = "\n".join(
        [
            method.upper(),
            quote(path or "/", safe="/-_.~"),
            _canonical_query(query),
            "".join(f"{n}:{values[n]}\n" for n in names),
            ";".join(names),
            _sha256(body),
        ]
    )
    day = target.amz_date[:8]
    scope = f"{day}/{target.region}/{target.service}/aws4_request"
    to_sign = "\n".join([ALGORITHM, target.amz_date, scope, _sha256(canonical.encode())])
    key = _hmac(f"AWS4{creds.secret_access_key}".encode(), day)
    for part in (target.region, target.service, "aws4_request"):
        key = _hmac(key, part)
    signature = hmac.new(key, to_sign.encode(), hashlib.sha256).hexdigest()
    return (
        f"{ALGORITHM} Credential={creds.access_key_id}/{scope}, "
        f"SignedHeaders={';'.join(names)}, Signature={signature}"
    )
