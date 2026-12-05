"""The system actor and the system tenant of rows that no user and no tenant own."""

import pytest
from launchwright.audit import SYSTEM_TENANT_ID, Actor, AuditEntry, build_record
from launchwright.kernel import Actor as KernelActor
from launchwright.kernel import LaunchwrightError
from launchwright.testing import FakeClock


def test_system_gives_a_kernel_actor_of_the_system_tenant_and_channel() -> None:
    actor = Actor.system("nightly-sync")
    assert isinstance(actor, KernelActor)
    assert (actor.user_id, actor.tenant_id, actor.via) == (
        "system:nightly-sync",
        SYSTEM_TENANT_ID,
        "system",
    )


def test_system_refuses_an_empty_name() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        Actor.system(" ")
    assert caught.value.code == "audit.record.invalid"


def test_build_record_writes_a_valid_row_for_the_system_actor(clock: FakeClock) -> None:
    entry = AuditEntry(
        action="jobs.sweep", entity="job", entity_id="sweep", tenant_id=SYSTEM_TENANT_ID
    )
    (statement,) = build_record(entry, actor=Actor.system("sweeper"), at=clock.now())
    params = statement.compile().params
    assert (params["tenant_id"], params["actor_id"], params["via"]) == (
        SYSTEM_TENANT_ID,
        "system:sweeper",
        "system",
    )


def test_equals_a_kernel_actor_with_the_same_fields() -> None:
    kernel = KernelActor(user_id="system:sweeper", tenant_id=SYSTEM_TENANT_ID, via="system")
    actor = Actor.system("sweeper")
    assert actor == kernel
    assert kernel == actor
    assert hash(actor) == hash(kernel)
    assert actor != KernelActor(user_id="system:other", tenant_id=SYSTEM_TENANT_ID, via="system")
