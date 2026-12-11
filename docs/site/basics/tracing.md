---
title: Request IDs and Tracing
sources:
  - modules/kernel/ts/src/services/trace.mts
  - modules/kernel/py/src/launchwright/kernel/trace.py
  - modules/http/ts/src/services/trace.mts
  - modules/http/py/src/launchwright/http/services/trace.py
  - modules/http/ts/src/services/forward.mts
  - modules/queue/ts/src/drivers/queue/contract.mts
  - modules/queue/ts/src/services/execute.mts
  - modules/queue/ts/src/services/outbox.mts
  - modules/queue/py/src/launchwright/queue/services/enqueue.py
  - modules/queue/py/src/launchwright/queue/services/worker.py
  - modules/queue/py/src/launchwright/queue/services/outbox.py
  - contracts/events/envelope.schema.json
  - contracts/jobs/table.json
synced:
  commit: 14848def6
  hash: sha256:8e12893cde674f555acf3a6290a4560924001ee6e636b3faf07fd1b44581c752
---

# Request IDs and Tracing

- [Introduction](#introduction)
- [The Request ID](#the-request-id)
  - [Trusting the Proxy](#trusting-the-proxy)
- [Log Lines](#log-lines)
- [Jobs and Events](#jobs-and-events)
  - [A Python Worker](#a-python-worker)
- [Your Own Work](#your-own-work)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

A support ticket says "the export failed at 14:02". Without a link between the request and the job
that it queued, you search the logs by time. Launchwright gives each request a trace. The trace has
a W3C [`traceparent`](https://www.w3.org/TR/trace-context/) and a request id. Each log line of the
request gets `requestId` and `traceId`. A job and an event that the request writes carry the trace,
so the log lines of the worker and of the listener have the same `traceId`, in TS and in Python.

This release carries the trace context only. It sends no span to a trace backend.

## The Request ID {#the-request-id}

The `http` module runs each request inside its trace. Each answer gets the header `x-request-id`,
the 404 and the 500 too. A client can show the id in an error message, and a person can then find
the log lines of that request:

```text
HTTP/1.1 500 Internal Server Error
x-request-id: 0193a5f4-7c1e-4b2a-9d3e-5f6a7b8c9d0e
```

Read the trace in a handler with `currentTrace()` of the kernel (Python `current_trace()`):

```ts
import { currentTrace } from '@launchwrighthq/kernel';

r.get('/v1/podcasts/:id/export', ({ ctx }) => {
  const trace = currentTrace();
  return { exportId: ctx.params.id, requestId: trace?.requestId };
});
```

### Trusting the Proxy {#trusting-the-proxy}

A load balancer or an edge can start the trace and send `traceparent` and `x-request-id`. The app
continues them only from a peer that it trusts. Config `http.trace.accept` decides:

| `accept` | The app continues the headers of |
|---|---|
| `proxy` (default) | A peer in `http.trustedProxies`. |
| `always` | Every peer. Use it only for an app that a private network alone reaches. |
| `never` | No peer. Each request starts a new trace. |

Any other request starts a new trace and gets a new request id (a UUID). A request id that a
trusted peer sends must have 1 to 128 characters of `A-Z a-z 0-9 . _ : / + = @ -`, else the app
makes a new one.

```ts
http: { trustedProxies: ['10.0.0.0/8'], trace: { accept: 'proxy' } },
```

A forward route sends the `traceparent` and `x-request-id` of the request to the app process. The
Python app behind it continues the trace when the Node process is in its `trustedProxies`.

## Log Lines {#log-lines}

The kernel logger, the `observe` log drivers and the Python log bridge add `requestId` and
`traceId` to each line that the request writes. You write no extra code:

```text
{"level":"error","time":"2026-11-14T14:02:11.120Z","msg":"http.request.failed","requestId":"0193a5f4-7c1e-4b2a-9d3e-5f6a7b8c9d0e","traceId":"4bf92f3577b34da6a3ce929d0e0e4736","module":"http","code":"http.internal"}
```

A field that your code passes with the same name wins. A line written outside a request, a job or
an event delivery has neither field.

## Jobs and Events {#jobs-and-events}

`queue.dispatch()` stores the current trace in the `trace` column of the job row:
`{ "traceparent": "00-...", "request_id": "..." }`. The worker runs the job inside a child span of
that trace, so `ctx.log` lines have the `traceId` and the `requestId` of the request. A job without
a trace, such as a job of a schedule, starts a new trace.

The outbox does the same. An event row gets a `trace` column, the envelope of the listener has
`trace`, and the relay runs each listener inside a child span. A job that a listener queues
continues the trace too.

The `postgres`, `rabbitmq`, `bullmq`, `sqs` and `fake` drivers carry the trace. The column needs
the migration of this release. Run `lw db diff` and `lw db migrate` after the upgrade.

### A Python Worker {#a-python-worker}

The TS `postgres` driver and the Python `postgres` driver share the job table. A Python worker
reads the `trace` column and runs the handler inside the trace, so a log line of a Python job has
the `traceId` of the TS request that queued it:

```python
@job("podcasts.transcribe", payload=Transcribe)
async def transcribe(p: Transcribe, ctx: JobContext) -> None:
    ctx.log.info("podcasts.transcribe.start")
```

```text
{"time":"2026-11-14T14:02:12.004+00:00","level":"info","logger":"launchwright.queue.podcasts.transcribe","msg":"podcasts.transcribe.start","requestId":"0193a5f4-7c1e-4b2a-9d3e-5f6a7b8c9d0e","traceId":"4bf92f3577b34da6a3ce929d0e0e4736"}
```

A Python `enqueue` and `write_outbox` store the current trace in the same way.

## Your Own Work {#your-own-work}

A command or a consumer of another broker can run its work inside a trace too. `startTrace()` starts
a new one, and `runWithTrace(trace, fn)` runs `fn` inside it (Python `start_trace()` and
`with use_trace(trace):`). `traceCarrier()` gives the carrier of the current trace for a row of your
own, and `traceFromCarrier(carrier)` continues it:

```ts
import { runWithTrace, startTrace } from '@launchwrighthq/kernel';

await runWithTrace(startTrace({ newRequestId: true }), () => importFeeds(app));
```

In Node, the trace follows each `await` of `fn` through `AsyncLocalStorage`. The kernel loads it at
run time, so an edge bundle does not import `node:async_hooks`. An edge runtime without it keeps
the trace for the synchronous part of `fn` only.

## Testing {#testing}

Send `traceparent` from a trusted address with `hono.request(path, init, { lwRemoteAddr })`, and
read the answer header and the log lines:

```ts
const res = await buildHonoApp(app, [table]).request('/v1/ping', { headers: { traceparent } }, { lwRemoteAddr: '10.0.0.7' });
expect(res.headers.get('x-request-id')).toBeTruthy();
```

The integration test `modules/queue/py/tests/integration/test_trace.py` runs a TS request that
queues a job, then a Python worker, and checks that the line of the job has the same `traceId`.

## Reference {#reference}

| Name | Runtime | Meaning |
|---|---|---|
| `http.trace.accept` | TS, Python | `proxy`, `always` or `never`. Default `proxy`. |
| `x-request-id` | TS, Python | The request id, on each answer. |
| `currentTrace()`, `current_trace()` | TS, Python | The trace of the running work, or none. |
| `startTrace()`, `start_trace()` | TS, Python | A new span: it continues a valid parent, else it starts a new trace. |
| `runWithTrace()`, `use_trace()` | TS, Python | Runs work inside a trace. |
| `traceCarrier()`, `trace_carrier()` | TS, Python | The `{ traceparent, request_id }` of a trace, for a row. |
| `traceFromCarrier()`, `trace_from_carrier()` | TS, Python | A child span of a carrier, or a new trace. |
| `trace` column | `queue_jobs`, `queue_outbox` | The carrier of the producer. |
