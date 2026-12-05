"""An httpx transport that answers like AWS Secrets Manager and SSM (JSON 1.1), EC2 IMDSv2, the
ECS credential endpoint and the Infisical REST API, read calls only. The shapes follow the
``StubCloud`` of the TS tests, which follows recorded responses of each service."""

from __future__ import annotations

import json
from collections.abc import Mapping
from typing import Any

import httpx
from launchwright.kernel import safe_equal

REGION = "eu-central-1"
STATIC_CREDENTIALS = {
    "accessKeyId": "AKIDFIXTURESTATIC001",
    "secretAccessKey": "fixture-static-secret",
}
ROLE_KEY_ID = "ASIAFIXTUREROLE00001"
IMDS_TOKEN = "fixture-imds-session-token"
IMDS_ROLE = "fixture-instance-role"
ECS_RELATIVE_URI = "/v2/credentials/fixture-task"
INFISICAL = {
    "clientId": "fixture-client-id",
    "clientSecret": "fixture-client-secret",
    "projectId": "fixture-project",
    "environment": "prod",
    "secretPath": "/",
}
INFISICAL_TOKEN = "fixture-infisical-access-token"
#: A fixed expiry far ahead, so a cached role credential stays fresh in every test.
ROLE_EXPIRY = "2099-01-01T00:00:00Z"
#: The page size of list calls, small so that a driver must follow NextToken.
PAGE = 2


def _json(status: int, body: object, content_type: str = "application/json") -> httpx.Response:
    headers = {"content-type": content_type}
    return httpx.Response(status, content=json.dumps(body).encode(), headers=headers)


class StubCloud:
    """The stored values by full name, and the requests that reached the stub."""

    def __init__(self, values: Mapping[str, str], prefix: str = "") -> None:
        self.values = {prefix + k: v for k, v in values.items()}
        self.requests: list[httpx.Request] = []
        self.aws_failure: str | None = None
        self.infisical_redirect: str | None = None

    def client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(transport=httpx.MockTransport(self._handle))

    def _handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        path = request.url.path
        if "x-amz-target" in request.headers:
            return self._aws(request)
        if path.startswith("/latest/"):
            return self._imds(request)
        if path.startswith("/v2/credentials/"):
            return self._ecs(request)
        if path.startswith("/api/"):
            return self._infisical(request)
        return httpx.Response(404, text="not found")

    def _aws_error(self, name: str) -> httpx.Response:
        body = {"__type": f"com.amazonaws#{name}", "message": "The request failed."}
        return _json(400, body, "application/x-amz-json-1.1")

    def _page(self, prefix: str, token: str | None) -> tuple[list[str], str | None]:
        names = sorted(k for k in self.values if k.startswith(prefix))
        start = int(token or 0)
        rest = str(start + PAGE) if start + PAGE < len(names) else None
        return names[start : start + PAGE], rest

    def _aws(self, request: httpx.Request) -> httpx.Response:
        auth = request.headers.get("authorization", "")
        if not auth.startswith("AWS4-HMAC-SHA256 Credential=") or f"/{REGION}/" not in auth:
            return self._aws_error("InvalidSignatureException")
        if self.aws_failure:
            return self._aws_error(self.aws_failure)
        target = request.headers["x-amz-target"]
        body: dict[str, Any] = json.loads(request.content or b"{}")
        ok = "application/x-amz-json-1.1"
        if target == "secretsmanager.GetSecretValue":
            value = self.values.get(body["SecretId"])
            if value is None:
                return self._aws_error("ResourceNotFoundException")
            return _json(200, {"Name": body["SecretId"], "SecretString": value}, ok)
        if target == "secretsmanager.ListSecrets":
            filters = body.get("Filters", [])
            prefix = next((f["Values"][0] for f in filters if f["Key"] == "name"), "")
            names, nxt = self._page(prefix, body.get("NextToken"))
            page = {"SecretList": [{"Name": n} for n in names]}
            return _json(200, {**page, **({"NextToken": nxt} if nxt else {})}, ok)
        if target == "AmazonSSM.GetParameter":
            value = self.values.get(body["Name"])
            if value is None:
                return self._aws_error("ParameterNotFound")
            parameter = {"Name": body["Name"], "Type": "SecureString", "Value": value}
            return _json(200, {"Parameter": parameter}, ok)
        if target == "AmazonSSM.DescribeParameters":
            filters = body.get("ParameterFilters", [])
            prefix = next((f["Values"][0] for f in filters if f["Key"] == "Name"), "")
            names, nxt = self._page(prefix, body.get("NextToken"))
            page = {"Parameters": [{"Name": n, "Type": "SecureString"} for n in names]}
            return _json(200, {**page, **({"NextToken": nxt} if nxt else {})}, ok)
        return self._aws_error("UnknownOperationException")

    def _credentials(self) -> dict[str, str]:
        return {
            "AccessKeyId": ROLE_KEY_ID,
            "SecretAccessKey": "fixture-role-secret-access-key",
            "Token": "fixture-role-session-token",
            "Expiration": ROLE_EXPIRY,
        }

    def _imds(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/latest/api/token":
            ttl = request.headers.get("x-aws-ec2-metadata-token-ttl-seconds")
            if request.method != "PUT" or not ttl:
                return httpx.Response(400)
            return httpx.Response(200, text=IMDS_TOKEN)
        if not safe_equal(request.headers.get("x-aws-ec2-metadata-token", ""), IMDS_TOKEN):
            return httpx.Response(401)
        base = "/latest/meta-data/iam/security-credentials/"
        if path == base:
            return httpx.Response(200, text=IMDS_ROLE)
        if path == base + IMDS_ROLE:
            return httpx.Response(200, text=json.dumps({"Code": "Success", **self._credentials()}))
        if path == "/latest/meta-data/placement/region":
            return httpx.Response(200, text=REGION)
        return httpx.Response(404)

    def _ecs(self, request: httpx.Request) -> httpx.Response:
        if request.url.path != ECS_RELATIVE_URI:
            return _json(404, {})
        arn = "arn:aws:iam::000000000000:role/fixture"
        return _json(200, {"RoleArn": arn, **self._credentials()})

    def _infisical(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/api/v1/auth/universal-auth/login" and request.method == "POST":
            body = json.loads(request.content)
            if (body.get("clientId"), body.get("clientSecret")) != (
                INFISICAL["clientId"],
                INFISICAL["clientSecret"],
            ):
                return _json(401, {"statusCode": 401, "message": "Invalid credentials"})
            login = {"accessToken": INFISICAL_TOKEN, "expiresIn": 7200, "tokenType": "Bearer"}
            return _json(200, login)
        if request.headers.get("authorization") != f"Bearer {INFISICAL_TOKEN}":
            return _json(401, {"statusCode": 401, "message": "Token missing"})
        if self.infisical_redirect is not None:
            return httpx.Response(302, headers={"location": f"{self.infisical_redirect}{path}"})
        scope = dict(request.url.params)
        expected = {
            "workspaceId": INFISICAL["projectId"],
            "environment": INFISICAL["environment"],
            "secretPath": INFISICAL["secretPath"],
        }
        if scope != expected:
            return _json(400, {"statusCode": 400, "message": "Bad scope"})
        raw = "/api/v3/secrets/raw"
        if path == raw:
            secrets = [{"secretKey": k, "secretValue": v} for k, v in self.values.items()]
            return _json(200, {"secrets": secrets, "imports": []})
        key = path[len(raw) + 1 :]
        value = self.values.get(key)
        if value is None:
            return _json(404, {"statusCode": 404, "message": f"Secret with name '{key}' not found"})
        return _json(200, {"secret": {"secretKey": key, "secretValue": value, "type": "shared"}})
