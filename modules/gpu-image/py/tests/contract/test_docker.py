from launchwright.gpu_image import CliDockerClient, FakeDockerClient
from launchwright.gpu_image.testing import DOCKER_CONTRACT, DockerEmulator
from launchwright.kernel.testing import contract_tests


class Usage:
    free = 123_456_789


def make_cli() -> CliDockerClient:
    return CliDockerClient(
        runner=DockerEmulator(), disk_usage=lambda _path: Usage(), env={"PATH": "/usr/bin"}
    )


test_fake = contract_tests(DOCKER_CONTRACT, FakeDockerClient)
test_cli = contract_tests(DOCKER_CONTRACT, make_cli)
