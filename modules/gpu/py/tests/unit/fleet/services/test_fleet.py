"""The fleet: rent with the env policy, supplier order, release, reap and
ownership (environment labels, orphans, the destroy cap, the label check)."""

from __future__ import annotations

import json
from typing import cast

import httpx
import pytest
from launchwright.gpu.fleet import (
    BROKER_TOKEN,
    BROKER_URL,
    HOST_ID,
    FakeGpuProvider,
    Fleet,
    PullCredential,
    VastGpuProvider,
    apply_env_policy,
)
from launchwright.kernel import LaunchwrightError

from ....support.fleet import BROKER, Clock, fleet, plan
from ....support.routes import Recorded

DB_URL = "postgresql://app:db-password-not-real@db.internal:5432/app"
STORE_KEY = "store-secret-key-not-real-0123456789"
PROJECT_ENV = {
    "DATABASE_URL": DB_URL,
    "STORAGE_DRIVERS_S3_SECRET_ACCESS_KEY": STORE_KEY,
    "AWS_SECRET_ACCESS_KEY": STORE_KEY,
    "HF_TOKEN": "hf-not-a-token",
    "LW_POOL": "speech",
}


async def test_an_untrusted_vast_host_gets_no_database_url_and_no_store_key(
    recorded: Recorded,
) -> None:
    router = recorded("vast.json")
    f = fleet(
        plan(("vast",), env=PROJECT_ENV),
        Clock(),
        drivers={"vast": {"apiKey": "vast-test-not-a-key"}},
    )
    [host] = await f.rent("speech")
    create = next(c for c in router.calls if c.request.url.path.startswith("/api/v0/asks/"))
    sent = json.loads(create.request.content)
    assert set(sent["env"]) == {BROKER_URL, BROKER_TOKEN, HOST_ID}
    assert sent["env"][BROKER_URL] == BROKER
    assert sent["env"][HOST_ID] == host.id
    assert sent["env"][BROKER_TOKEN].startswith(f"lwb.{host.id}.")
    raw = create.request.content.decode()
    assert DB_URL not in raw
    assert "postgresql://" not in raw
    assert STORE_KEY not in raw
    assert "hf-not-a-token" not in raw
    assert host.trust == "untrusted"
    assert host.state == "starting"
    assert host.machine_id == "7001"


async def test_a_trusted_host_gets_the_pool_env() -> None:
    f = fleet(plan(env={"LW_POOL": "speech"}), Clock())
    [host] = await f.rent("speech")
    driver = cast(FakeGpuProvider, f.manager.driver("fake"))
    env = driver.machines[host.machine_id or ""].env
    assert env["LW_POOL"] == "speech"
    assert env[HOST_ID] == host.id
    assert host.trust == "trusted"


async def test_an_untrusted_fake_host_is_stripped_too() -> None:
    f = fleet(plan(env=PROJECT_ENV), Clock(), drivers={"fake": {"policy": "untrusted"}})
    [host] = await f.rent("speech")
    driver = cast(FakeGpuProvider, f.manager.driver("fake"))
    assert set(driver.machines[host.machine_id or ""].env) == {BROKER_URL, BROKER_TOKEN, HOST_ID}


def test_the_policy_refuses_a_connection_string_in_an_allowed_key() -> None:
    with pytest.raises(LaunchwrightError) as info:
        apply_env_policy({BROKER_URL: DB_URL}, "untrusted")
    assert info.value.code == "gpu.fleet.env_refused"
    assert DB_URL not in str(info.value)
    with pytest.raises(LaunchwrightError):
        apply_env_policy({BROKER_URL: "http://broker.example.test"}, "untrusted")
    kept = apply_env_policy({**PROJECT_ENV, BROKER_URL: BROKER}, "untrusted")
    assert kept.env == {BROKER_URL: BROKER}
    assert "DATABASE_URL" in kept.stripped


async def test_rent_tries_the_next_supplier_when_the_first_has_no_offer() -> None:
    f = fleet(
        plan(("fake", "spare")),
        Clock(),
        drivers={"fake": {"offers": []}, "spare": {}},
    )
    f.manager.extend("spare", lambda cfg: FakeGpuProvider(cfg))
    [host] = await f.rent("speech")
    assert host.provider == "spare"
    assert host.price_minor == 90
    await f.release(host.id)
    spare = cast(FakeGpuProvider, f.manager.driver("spare"))
    assert spare.destroyed == [host.machine_id]


async def test_rent_without_any_offer_names_what_it_tried() -> None:
    f = fleet(plan(), Clock(), drivers={"fake": {"offers": []}})
    with pytest.raises(LaunchwrightError) as info:
        await f.rent("speech")
    assert info.value.code == "gpu.fleet.no_capacity"
    assert info.value.context["tried"] == ["fake:no offer"]


async def test_release_destroys_the_machine_and_writes_a_cost_row() -> None:
    clock = Clock()
    f = fleet(plan(), clock)
    [host] = await f.rent("speech")
    clock.advance(minutes=30)
    released = await f.release(host.id)
    driver = cast(FakeGpuProvider, f.manager.driver("fake"))
    assert driver.destroyed == [host.machine_id]
    assert released.state == "released"
    [row] = await f.store.ledger(clock.now.replace(hour=0), clock.advance(seconds=1))
    assert (row.kind, row.amount_minor, row.seconds) == ("machine", 45, 1800.0)
    assert await f.release(host.id) == released


async def test_reap_marks_hosts_whose_machine_died() -> None:
    f = fleet(plan(), Clock())
    [host] = await f.rent("speech")
    driver = cast(FakeGpuProvider, f.manager.driver("fake"))
    driver.set_state(host.machine_id or "", "dead")
    assert await f.reap() == [host.machine_id]
    assert (await f.store.get_host(host.id)) is not None
    assert await f.store.hosts() == []


async def test_a_host_released_during_create_has_its_new_machine_destroyed() -> None:
    from typing import Any, cast

    from launchwright.gpu.fleet import FakeGpuProvider

    from ....support.fleet import Clock, fleet, plan

    f = fleet(plan(), Clock())
    driver = cast(FakeGpuProvider, f.manager.driver("fake"))
    real_create = driver.create

    def create_then_release(*args: Any, **kwargs: Any) -> Any:
        machine = real_create(*args, **kwargs)
        # Another actor releases the host while the provider is still creating it.
        host = next(h for h in f.store._hosts.values() if h.state == "requested")  # type: ignore[attr-defined]
        f.store._hosts[host.id] = host.__class__(**{**host.__dict__, "state": "released"})  # type: ignore[attr-defined]
        return machine

    driver.create = create_then_release  # type: ignore[method-assign]
    [host] = await f.rent("speech", count=1)
    assert host.state == "released"
    assert driver.destroyed, "the machine made after the release must be destroyed"


def test_runpod_serverless_is_untrusted() -> None:
    from launchwright.gpu.fleet.drivers.gpu_provider.runpod_serverless import (
        RunpodServerlessGpuProvider,
    )

    assert RunpodServerlessGpuProvider({"apiKey": "k"}).env_policy() == "untrusted"


PROD = {"environment": "prod", "orphanGraceSeconds": 900, "maxDestroys": 2}


def fake(f: object) -> FakeGpuProvider:
    return cast(FakeGpuProvider, f.manager.driver("fake"))  # type: ignore[attr-defined]


async def test_puts_the_environment_in_each_host_label() -> None:
    f = fleet(plan(), Clock(), fleet_settings=PROD)
    [host] = await f.rent("speech")
    assert host.label == f"lw-prod-speech-{host.id[-12:]}"


async def test_takes_a_dev_environment_with_the_machine_name() -> None:
    f = fleet(plan(), Clock(), fleet_settings={**PROD, "environment": "dev-2"})
    [host] = await f.rent("speech")
    assert host.label == f"lw-dev-2-speech-{host.id[-12:]}"


async def test_never_reaps_a_machine_of_another_environment() -> None:
    clock = Clock()
    f = fleet(plan(), clock, fleet_settings=PROD)
    other = fake(f).place("lw-staging-speech-000000000001", state="dead")
    stray = fake(f).place("lw-staging-speech-000000000002")
    clock.advance(hours=2)
    assert await f.reap() == []
    assert set(fake(f).machines) == {other, stray}


async def test_never_reaps_a_machine_of_an_environment_that_extends_its_name() -> None:
    clock = Clock()
    f = fleet(plan(), clock, fleet_settings={**PROD, "environment": "dev"})
    other = fake(f).place("lw-dev-laptop-speech-000000000001", state="dead")
    stray = fake(f).place("lw-dev-laptop-speech-000000000002")
    clock.advance(hours=2)
    assert await f.reap() == []
    assert set(fake(f).machines) == {other, stray}


async def test_destroys_an_orphan_only_after_the_grace() -> None:
    clock = Clock()
    f = fleet(plan(), clock, fleet_settings=PROD)
    orphan = fake(f).place("lw-prod-speech-00000000000a")
    assert await f.reap() == []
    clock.advance(seconds=PROD["orphanGraceSeconds"] - 1)
    assert await f.reap() == []
    clock.advance(seconds=1)
    assert await f.reap() == [orphan]
    assert fake(f).destroyed == [orphan]


async def test_keeps_a_machine_that_a_live_host_owns() -> None:
    clock = Clock()
    f = fleet(plan(), clock, fleet_settings=PROD)
    [host] = await f.rent("speech")
    clock.advance(hours=3)
    assert await f.reap() == []
    assert host.machine_id in fake(f).machines


async def test_destroys_at_most_the_cap_in_one_reap() -> None:
    clock = Clock()
    f = fleet(plan(), clock, fleet_settings=PROD)
    dead = [fake(f).place(f"lw-prod-speech-00000000000{i}", state="dead") for i in range(3)]
    assert await f.reap() == dead[:2]
    assert await f.reap() == dead[2:]


async def test_stops_releases_at_the_cap_of_a_pass() -> None:
    f = fleet(plan(pool={"max": 3}), Clock(), fleet_settings=PROD)
    hosts = await f.rent("speech", count=3)
    f.begin_pass()
    await f.release(hosts[0].id)
    await f.release(hosts[1].id)
    with pytest.raises(LaunchwrightError) as info:
        await f.release(hosts[2].id)
    assert info.value.code == "gpu.fleet.destroy_cap"
    f.end_pass()
    assert (await f.release(hosts[2].id)).state == "released"


async def test_hands_back_the_pull_credential_of_a_released_host(recorded: Recorded) -> None:
    router = recorded("vast.json")
    revoked: list[str] = []

    class Source:
        server = "ghcr.io"

        def issue(self, label: str) -> PullCredential:
            return PullCredential("x-access-token", "ghs-one-machine", self.server)

        def revoke(self, label: str) -> None:
            revoked.append(label)

    f = fleet(plan(("vast",)), Clock(), drivers={"vast": {"apiKey": "vast-test-not-a-key"}})
    f.manager.extend("vast", lambda cfg: VastGpuProvider(cfg, credentials=Source()))
    [host] = await f.rent("speech")
    status = {"id": 7001, "label": host.label, "actual_status": "running", "dph_total": 0.95}
    router.route(method="GET", url="https://console.vast.ai/api/v0/instances/7001/").mock(
        return_value=httpx.Response(200, json={"instances": status})
    )
    await f.release(host.id)
    assert revoked == [host.label]


async def test_never_destroys_a_machine_that_now_has_another_label() -> None:
    f = fleet(plan(), Clock(), fleet_settings=PROD)
    [host] = await f.rent("speech")
    machine = host.machine_id or ""
    fake(f).relabel(machine, "someone-else")
    with pytest.raises(LaunchwrightError) as info:
        await f.release(host.id)
    assert info.value.code == "gpu.fleet.label_mismatch"
    assert machine in fake(f).machines
    stored = await f.store.get_host(host.id)
    assert stored is not None
    assert (stored.state, stored.release_reason) == ("dead", "label mismatch")


async def test_never_destroys_an_unrecorded_machine_without_an_environment() -> None:
    clock = Clock()
    f = fleet(plan(), clock, fleet_settings={"orphanGraceSeconds": 900})
    live = fake(f).place("lw-prod-speech-000000000001")
    dead = fake(f).place("lw-prod-speech-000000000002", state="dead")
    assert await f.reap() == []
    clock.advance(hours=2)
    assert await f.reap() == []
    assert {live, dead} <= set(fake(f).machines)
    assert fake(f).destroyed == []


async def test_destroys_an_orphan_of_its_own_records_without_an_environment() -> None:
    clock = Clock()
    f = fleet(plan(), clock, fleet_settings={"orphanGraceSeconds": 900})
    [host] = await f.rent("speech")
    await f.store.update_host(host.id, state="dead", release_reason="create failed (uncertain)")
    assert await f.reap() == []
    clock.advance(seconds=900)
    assert await f.reap() == [host.machine_id]


def neighbour(f: Fleet, environment: str) -> Fleet:
    """A fleet of another environment on the same store and the same supplier account."""
    settings = f.settings.model_copy(update={"environment": environment})
    return Fleet(f.manager, f.store, f.plan, settings, clock=f.clock)


async def test_down_releases_only_the_hosts_of_its_own_environment() -> None:
    laptop = fleet(plan(), Clock(), fleet_settings={**PROD, "environment": "dev-laptop"})
    others = [neighbour(laptop, "staging"), neighbour(laptop, "dev-other")]
    [own] = await laptop.rent("speech")
    kept = [host for other in others for host in await other.rent("speech")]
    assert [h.id for h in await laptop.down()] == [own.id]
    assert fake(laptop).destroyed == [own.machine_id]
    for host in kept:
        stored = await laptop.store.get_host(host.id)
        assert stored is not None
        assert (stored.live, stored.released_at) == (True, None)
        assert host.machine_id in fake(laptop).machines


async def test_status_lists_only_the_hosts_of_its_own_environment() -> None:
    laptop = fleet(plan(), Clock(), fleet_settings={**PROD, "environment": "dev-laptop"})
    staging = neighbour(laptop, "staging")
    [own] = await laptop.rent("speech")
    [theirs] = await staging.rent("speech")
    assert [h.id for h in await laptop.status()] == [own.id]
    assert [h.id for h in await staging.status()] == [theirs.id]
