"""The ``aws-ssm`` store driver: AWS Systems Manager Parameter Store, read side."""

from typing import Any

import httpx
from launchwright.kernel import BaseDriver, Clock
from launchwright.secrets.drivers.store.contract import LIST, STORE_SPEC_VERSION
from launchwright.secrets.services.aws import AwsAccess, AwsConfig, AwsJsonClient

NOT_FOUND = "ParameterNotFound"


class SsmConfig(AwsConfig):
    path: str = ""
    """Prepended to each key to form the parameter name, for example ``/myapp/prod/``."""


class AwsSsmDriver(BaseDriver):
    """One parameter per key, named ``path + key``, read with decryption. It supports ``list``."""

    def __init__(
        self,
        cfg: dict[str, Any],
        access: AwsAccess | None = None,
        *,
        client: httpx.AsyncClient | None = None,
        clock: Clock | None = None,
    ) -> None:
        super().__init__("aws-ssm", STORE_SPEC_VERSION, [LIST])
        c = SsmConfig.model_validate(cfg)
        self._path = c.path
        self._aws = AwsJsonClient(
            self.name, "ssm", "AmazonSSM", c, access or AwsAccess(), client=client, clock=clock
        )

    async def get(self, key: str) -> str | None:
        payload = {"Name": self._path + key, "WithDecryption": True}
        out = await self._aws.call(
            "GetParameter", payload, label="get", key=key, not_found=NOT_FOUND
        )
        if out is None:
            return None
        value = out.get("Parameter", {}).get("Value")
        return value if isinstance(value, str) else None

    async def list(self, prefix: str) -> list[str]:
        full = self._path + prefix
        keys: list[str] = []
        token: str | None = None
        while True:
            payload: dict[str, Any] = {}
            if full:
                payload["ParameterFilters"] = [
                    {"Key": "Name", "Option": "BeginsWith", "Values": [full]}
                ]
            if token:
                payload["NextToken"] = token
            out = await self._aws.call("DescribeParameters", payload, label="list", key=prefix)
            names = (p.get("Name") for p in (out or {}).get("Parameters", []))
            cut = len(self._path)
            keys += [n[cut:] for n in names if isinstance(n, str) and n.startswith(full)]
            token = (out or {}).get("NextToken")
            if not token:
                return sorted(keys)

    async def close(self) -> None:
        await self._aws.close()

