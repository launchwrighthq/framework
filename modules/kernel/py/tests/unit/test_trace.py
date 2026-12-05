import asyncio
import io
import json

import pytest
from launchwright.kernel import (
    current_trace,
    format_traceparent,
    json_logger,
    parse_traceparent,
    start_trace,
    trace_carrier,
    trace_from_carrier,
    use_trace,
)

# The example header of the W3C trace context recommendation.
TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736"
PARENT = f"00-{TRACE_ID}-00f067aa0ba902b7-01"


def test_reads_the_parts_of_a_valid_traceparent() -> None:
    found = parse_traceparent(PARENT)
    assert found is not None
    assert (found.trace_id, found.parent_id, found.flags) == (TRACE_ID, "00f067aa0ba902b7", "01")


@pytest.mark.parametrize(
    "value",
    [
        None,
        PARENT.upper(),
        f"00-{'0' * 32}-00f067aa0ba902b7-01",
        f"00-{TRACE_ID}-{'0' * 16}-01",
        f"ff-{TRACE_ID}-00f067aa0ba902b7-01",
        f"{PARENT}-extra",
    ],
)
def test_refuses_a_traceparent_with_a_defect(value: str | None) -> None:
    assert parse_traceparent(value) is None


def test_continues_a_valid_parent_with_a_new_span() -> None:
    trace = start_trace(PARENT, "req-1")
    assert (trace.trace_id, trace.flags, trace.request_id) == (TRACE_ID, "01", "req-1")
    assert trace.span_id != "00f067aa0ba902b7"


def test_starts_a_new_trace_and_request_id_for_bad_input() -> None:
    trace = start_trace("garbage", "has space", new_request_id=True)
    assert trace.trace_id != TRACE_ID
    assert trace.request_id is not None
    assert len(trace.request_id) == 36


async def test_puts_the_trace_on_log_lines_and_on_started_tasks() -> None:
    out = io.StringIO()
    log = json_logger(stream=out, name="lw.test.trace")
    trace = start_trace(PARENT, "req-2")

    async def child() -> str | None:
        found = current_trace()
        return None if found is None else found.request_id

    with use_trace(trace):
        log.info("inside")
        assert await asyncio.create_task(child()) == "req-2"
    log.info("outside")
    lines = [json.loads(line) for line in out.getvalue().splitlines()]
    assert [(e["msg"], e.get("requestId"), e.get("traceId")) for e in lines] == [
        ("inside", "req-2", TRACE_ID),
        ("outside", None, None),
    ]


def test_round_trips_a_trace_through_a_row_carrier() -> None:
    trace = start_trace(PARENT, "req-3")
    carrier = trace_carrier(trace)
    assert carrier == {"traceparent": format_traceparent(trace), "request_id": "req-3"}
    child = trace_from_carrier(carrier)
    assert (child.trace_id, child.request_id) == (TRACE_ID, "req-3")
    assert trace_carrier() is None
    assert trace_from_carrier(None).trace_id != TRACE_ID
