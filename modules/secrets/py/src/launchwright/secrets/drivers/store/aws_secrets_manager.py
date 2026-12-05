"""The ``aws-secrets-manager`` store driver: AWS Secrets Manager, read side."""

import base64
import binascii
from typing import Any

import httpx
from launchwright.kernel import BaseDriver, Clock
from launchwright.secrets.drivers.store.contract import LIST, STORE_SPEC_VERSION
from launchwright.secrets.services.aws import AwsAccess, AwsConfig, AwsJsonClient, aws_error

NOT_FOUND = "ResourceNotFoundException"


class SecretsManagerConfig(AwsConfig):
    prefix: str = ""
    """Prepended to each key to form the secret name, for example ``myapp/prod/``."""


class AwsSecretsManagerDriver(BaseDriver):
    """One secret per key, named ``prefix + key``, with a string value. It supports ``list``."""

    def __init__(
        self,
        cfg: dict[str, Any],
        access: AwsAccess | None = None,
        *,
        client: httpx.AsyncClient | None = None,
        clock: Clock | None = None,
    ) -> None:
        super().__init__("aws-secrets-manager", STORE_SPEC_VERSION, [LIST])
        c = SecretsManagerConfig.model_validate(cfg)
        self._prefix = c.prefix
        self._aws = AwsJsonClient(
            self.name, "secretsmanager", "secretsmanager", c, access or AwsAccess(),
            client=client, clock=clock,
        )

    async def get(self, key: str) -> str | None:
        payload = {"SecretId": self._prefix + key}
        out = await self._aws.call(
            "GetSecretValue", payload, label="get", key=key, not_found=NOT_FOUND
        )
        if out is None:
            return None
        if isinstance(out.get("SecretString"), str):
            return str(out["SecretString"])
        binary = out.get("SecretBinary")
        if not isinstance(binary, str):
            return None
        try:
            return base64.b64decode(binary, validate=True).decode("utf-8")
        except (binascii.Error, UnicodeDecodeError) as error:
            raise aws_error(self.name, "get", key, "SecretBinary is not UTF-8 base64") from error

    async def list(self, prefix: str) -> list[str]:
        full = self._prefix + prefix
        keys: list[str] = []
        token: str | None = None
        while True:
            payload: dict[str, Any] = {}
            if full:
                payload["Filters"] = [{"Key": "name", "Values": [full]}]
            if token:
                payload["NextToken"] = token
            out = await self._aws.call("ListSecrets", payload, label="list", key=prefix) or {}
            names = (s.get("Name") for s in out.get("SecretList", []))
            cut = len(self._prefix)
            keys += [n[cut:] for n in names if isinstance(n, str) and n.startswith(full)]
            token = out.get("NextToken")
            if not token:
                return sorted(keys)

    async def close(self) -> None:
        await self._aws.close()
