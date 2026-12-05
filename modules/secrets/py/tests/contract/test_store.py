"""Every Python store driver runs the store suite of ``fixtures/contract/store.cases.json``, the
cloud drivers against an in-memory stub of each service. No test calls a live service."""

import json
from pathlib import Path

from launchwright.kernel.testing import contract_tests
from launchwright.secrets import (
    AwsSecretsManagerDriver,
    AwsSsmDriver,
    FakeSecretsDriver,
    FileSecretsDriver,
    InfisicalSecretsDriver,
    InstanceSecretsDriver,
)
from launchwright.secrets.testing import STORE_CONTRACT, STORE_SEED

from ..support.stub_cloud import (
    ECS_RELATIVE_URI,
    INFISICAL,
    REGION,
    STATIC_CREDENTIALS,
    StubCloud,
)

FIXTURES = Path(__file__).parents[3] / "fixtures"
STORE_FILE = FIXTURES / "store" / "store.env.example"
STUB = "http://stub.test"


def test_lists_the_cases_of_the_shared_file_in_order() -> None:
    cases = json.loads((FIXTURES / "contract" / "store.cases.json").read_text())["cases"]
    assert [c.name for c in STORE_CONTRACT.cases] == [c["name"] for c in cases]


def make_secrets_manager() -> AwsSecretsManagerDriver:
    cloud = StubCloud(STORE_SEED, "myapp/prod/")
    cfg = {"region": REGION, "endpoint": STUB, "prefix": "myapp/prod/", **STATIC_CREDENTIALS}
    return AwsSecretsManagerDriver(cfg, client=cloud.client())


def make_ssm() -> AwsSsmDriver:
    cloud = StubCloud(STORE_SEED, "/myapp/prod/")
    cfg = {"region": REGION, "endpoint": STUB, "path": "/myapp/prod/", **STATIC_CREDENTIALS}
    return AwsSsmDriver(cfg, client=cloud.client())


def make_instance_imds() -> InstanceSecretsDriver:
    cloud = StubCloud(STORE_SEED, "myapp/")
    cfg = {
        "store": "aws-secrets-manager",
        "source": "imds",
        "imdsEndpoint": STUB,
        "endpoint": STUB,
        "prefix": "myapp/",
    }
    return InstanceSecretsDriver(cfg, client=cloud.client())


def make_instance_ecs() -> InstanceSecretsDriver:
    cloud = StubCloud(STORE_SEED, "/myapp/")
    cfg = {
        "store": "aws-ssm",
        "ecsEndpoint": STUB,
        "ecsRelativeUri": ECS_RELATIVE_URI,
        "region": REGION,
        "endpoint": STUB,
        "path": "/myapp/",
    }
    return InstanceSecretsDriver(cfg, client=cloud.client())


def make_infisical() -> InfisicalSecretsDriver:
    cloud = StubCloud(STORE_SEED)
    return InfisicalSecretsDriver({"siteUrl": STUB, **INFISICAL}, client=cloud.client())


test_fake_store = contract_tests(
    STORE_CONTRACT, lambda: FakeSecretsDriver({"values": dict(STORE_SEED)})
)
test_file_store = contract_tests(
    STORE_CONTRACT, lambda: FileSecretsDriver({"path": str(STORE_FILE)})
)
test_secrets_manager_store = contract_tests(STORE_CONTRACT, make_secrets_manager)
test_ssm_store = contract_tests(STORE_CONTRACT, make_ssm)
test_instance_imds_store = contract_tests(STORE_CONTRACT, make_instance_imds)
test_instance_ecs_store = contract_tests(STORE_CONTRACT, make_instance_ecs)
test_infisical_store = contract_tests(STORE_CONTRACT, make_infisical)
