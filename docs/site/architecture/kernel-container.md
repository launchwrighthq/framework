---
title: Kernel and Container
sources:
  - modules/kernel/README.md
  - modules/kernel/ts/src/config.mts
  - modules/kernel/ts/src/tokens.mts
  - modules/kernel/ts/src/services/app.mts
  - modules/kernel/ts/src/services/container.mts
  - modules/kernel/ts/src/services/clock.mts
  - modules/kernel/py/src/launchwright/kernel/provider.py
  - modules/http/ts/src/tokens.mts
  - modules/cache/ts/src/services/manager.mts
  - modules/cache/ts/src/tokens.mts
  - modules/kernel/ts/src/events.mts
  - modules/db/ts/src/services/client.mts
  - modules/db/py/src/launchwright/db/services/commit.py
synced:
  commit: 2a8fa7438
  hash: sha256:f39c04c44b62e0ba33849ce2d64c0840951d96caa035a7130584f06de395a0c4
---

# Kernel and Container

- [Introduction](#introduction)
- [Tokens](#tokens)
  - [Defining a Token](#defining-a-token)
  - [The Core Tokens](#the-core-tokens)
- [Binding Services](#binding-services)
  - [Lifetimes](#lifetimes)
  - [Per-Request Services](#per-request-services)
  - [Replacing a Binding](#replacing-a-binding)
  - [Reacting to a Service Event](#reacting-to-a-service-event)
  - [Decorating a Binding](#decorating-a-binding)
  - [Policy Tokens](#policy-tokens)
  - [Joining a Transaction](#joining-a-transaction)
- [Resolving Services](#resolving-services)
  - [Resolution Errors](#resolution-errors)
  - [Listing the Bindings](#listing-the-bindings)
- [Disposing Services](#disposing-services)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The kernel is the base package of every module: `@launchwrighthq/kernel`. It holds the container,
the providers, the driver managers, the config store, the event bus, the logger and the errors. This
page covers the container, the object that holds every service of an app. A Python app builds
its container with `make_container`, and `make_container(..., app="<app>")` keeps the providers of
one app, as [Building the Container](typescript-python.md#building-the-container) shows.

The container resolves a service by a typed token. It has no decorators and no reflection. The
running example is the `podcasts` project of [Installation](../getting-started/installation.md). It
adds a feed service that reads the episode list through the cache.

## Tokens {#tokens}

### Defining a Token {#defining-a-token}

A token is the key of a binding. It carries the type of the service, so `get` returns that type
without a cast. Each call of `token` makes a new key, so two tokens with one name stay apart:

```ts
import { CACHE, type CacheManager } from '@launchwrighthq/cache';
import { token } from '@launchwrighthq/kernel';
import { loadEpisodes } from './episodes.mts';

export class FeedService {
  constructor(private readonly cache: CacheManager) {}

  episodes(): Promise<unknown[]> {
    return this.cache.wrap('episodes:list', 60_000, loadEpisodes);
  }
}

export const FEED = token<FeedService>('podcasts.feed');
```

Name a token `<module>.<service>`. The name shows in errors and in `app.bindings()`. Export the token
from the `tokens.mts` file of the module, as `CACHE` is exported from `@launchwrighthq/cache`.

### The Core Tokens {#the-core-tokens}

`createApp` binds six tokens before any provider runs:

| Token | Service |
|---|---|
| `APP` | The app itself. |
| `CONFIG` | The `ConfigStore`. `section<T>(name)` returns a validated config section. The section `stamp` is always there. |
| `LOGGER` | The `Logger`. `jsonLogger` writes one JSON line per entry. The default logger binds `release` of the config section `stamp` on each line. It replaces the value of a secret field with `[redacted]`: a key that holds the words of a term of `DEFAULT_REDACT` in a row, where the last word may take an `s`. So `api_key` and `inputTokens` are hidden, and `monkey` and `cacheKey` are not. Option `redact` adds terms, and option `allow` keeps whole keys visible. The project lists of config `secrets.redact` apply too: `words` adds terms and `allow` keeps keys. The secrets provider sets them with `setRedactLists` at register, and the logger reads them at each line. |
| `EVENTS` | The `EventBus`. [Events](../digging-deeper/events.md) covers it. |
| `CLOCK` | The `Clock`. Module code reads time and waits only through it. |
| `RUNNING_APP` | The facts of this process: `name`, the app part of `CreateAppOptions.app` (`api` of `api.worker`), and `dev`, config `kernel.dev`, true in a `lw dev` process. |

A module never calls `Date.now` or `setTimeout` for its own logic. It reads
`app.get(CLOCK).now()`. A test binds a fake clock instead.

## Binding Services {#binding-services}

### Lifetimes {#lifetimes}

A provider binds a service in `register()`, with one of four methods. Each takes a token and a
factory. The factory gets the container, so it can resolve its own dependencies:

```ts
import { CACHE } from '@launchwrighthq/cache';
import { provider } from '@launchwrighthq/kernel';
import { FEED, FeedService } from './feed.mts';

export const podcastsProvider = provider({
  name: 'podcasts',
  requires: ['cache'],
  register(app) {
    app.singleton(FEED, (c) => new FeedService(c.get(CACHE)));
  },
});
```

| Method | One instance per |
|---|---|
| `singleton(token, factory)` | App. The factory runs on the first `get`. |
| `scoped(token, factory)` | Scope that `createScope()` opens. |
| `transient(token, factory)` | Call of `get`. |
| `instance(token, value)` | Never built. The value is the binding. |

The root container is also a scope. A `get` of a scoped token on the app gives one app-wide
instance. [Providers](providers.md) explains `register()` and the order of providers.

### Per-Request Services {#per-request-services}

The `http` module opens one scope for each request and binds `REQUEST` in it. A scoped service can
read the request and live as long as the request. In `podcasts`, a listener record comes from the
actor of the request:

```ts
import { REQUEST } from '@launchwrighthq/http';
import { token } from '@launchwrighthq/kernel';

export interface Listener {
  id: string | undefined;
}

export const LISTENER = token<Listener>('podcasts.listener');
```

```ts
register(app) {
  app.scoped(LISTENER, (c) => ({ id: c.get(REQUEST).actor?.userId }));
},
```

A handler reads it with `ctx.get(LISTENER)`. Every call in one request gets the same object. The
next request gets a new one. The queue worker and the CLI open scopes the same way, one for each job
or command.

### Replacing a Binding {#replacing-a-binding}

A token has one binding. A later `singleton`, `scoped`, `transient` or `instance` call for the same
token replaces the earlier one. This is how a project replaces a service of a module. The project
provider lists the module in `requires`, so it registers after it:

```ts
register(app) {
  app.singleton(FEED, (c) => new PremiumFeedService(c.get(CACHE)));
},
```

### Reacting to a Service Event {#reacting-to-a-service-event}

A step that runs after a framework service changes state needs no new binding. Each stateful
service emits a named event after the change, and `contracts/events/<module>.json` lists every
name with its payload. Listen in the `boot()` of a provider. This listener sends a welcome mail when
the `rbac` module gives a user a role:

```ts
import { outbox } from '@launchwrighthq/queue';
import { roleAssigned } from '@launchwrighthq/rbac';

boot(app) {
  outbox.on(roleAssigned, async (event) => {
    await welcome.send(event.payload.userId, event.payload.roleId);
  }, { name: 'podcasts.role-welcome' });
},
```

The listener runs after the commit, at least once. [Events](../digging-deeper/events.md#reacting-to-framework-services)
gives the delivery rules. Decorate a binding only when the step must run inside the call.

### Decorating a Binding {#decorating-a-binding}

A project often keeps the logic of a framework service and adds a step around it, such as a count,
a log line or a cache. `app.decorate(token, (inner, c) => wrapper)` wraps the current binding of the
token. The wrapper gets the instance that the earlier binding builds, with the same lifetime. It
needs no subclass, so a change of a private member of the framework class does not break it. In
`podcasts`, a project provider counts the calls of the `llm` service:

```ts
import { LLM } from '@launchwrighthq/llm';
import { provider } from '@launchwrighthq/kernel';

export let calls = 0;

export const countingProvider = provider({
  name: 'podcasts-llm-count',
  requires: ['llm'],
  register(app) {
    app.decorate(LLM, (inner) =>
      new Proxy(inner, {
        get(target, prop) {
          const member = Reflect.get(target, prop, target);
          if (prop !== 'chat') return typeof member === 'function' ? member.bind(target) : member;
          return (...args: Parameters<typeof target.chat>) => {
            calls += 1;
            return target.chat(...args);
          };
        },
      }),
    );
  },
});
```

The provider lists the module in `requires`, so the module binds the token first. Several
decorators apply in the order of the calls, and each one wraps the result of the one before it. A
`decorate` of a token with no binding throws `kernel.unbound`. `app.bindings()` names the binder of
the base binding in `boundBy` and the binder of each decorator in `decoratedBy`.

`dispose()` calls the `dispose()` of the outer wrapper. A wrapper without `dispose()` leaves the
call to the inner instance, so a `Proxy` that passes every member disposes the inner instance once.
A Python provider wraps a service with the `decorate` of dishka, as
[TypeScript and Python](typescript-python.md#decorating-a-service) shows.

### Policy Tokens {#policy-tokens}

Some services make one decision that a project often wants to change, such as when to try the next
model. Each such decision is a function under its own token. The module binds the default, which
keeps the framework behavior. A project binds its own function with `instance`, or wraps the
default with `decorate`, and the rest of the service stays as it is.

| Module | Token | Default | What it decides |
|---|---|---|---|
| `llm` | `LLM_FAILOVER` | `defaultFailover` | After a failed attempt: retry the link, go to the next link, or stop. |
| `llm` | `LLM_ANSWER_CHECK` | `defaultAnswerCheck` | Whether a chat answer passes before `accept`: a refusal, a blank answer or bad JSON fails. |
| `llm` | `LLM_CHAIN_WALK` | `defaultChainWalk` | The links of the chain that a call tries, and their order. |
| `observe` | `OBSERVE_REDACT_WORDS` | `REDACT_TERMS` | The key words whose values redaction hides before a driver sends a record. |
| `proxy` | `PROXY_CLAIM_FILTER` | `defaultClaimFilter` | Which listed exits a holder may claim. |

In `podcasts`, a blank summary must stop the call instead of trying the next model:

```ts
import { defaultFailover, LLM_FAILOVER } from '@launchwrighthq/llm';
import { provider } from '@launchwrighthq/kernel';

export const failoverProvider = provider({
  name: 'podcasts-failover',
  requires: ['llm'],
  register(app) {
    app.instance(LLM_FAILOVER, (input) => (input.err.kind === 'blank' ? { action: 'stop' } : defaultFailover(input)));
  },
});
```

The function gets the error, the attempt number, the limits of the call and the retry config. The
budget of the call still applies after it.

In Python, the type of the policy is its key. The module provider provides the default, and a
project provider after it in the provider list provides its own or decorates it with dishka
`decorate`.

| Module | Python type | Default |
|---|---|---|
| `llm` | `FailoverPolicy`, `AnswerCheck`, `ChainWalk` | `default_failover`, `default_answer_check`, `default_chain_walk` |
| `observe` | `RedactWords` | `REDACT_TERMS` |
| `proxy` | `ClaimFilter` | `default_claim_filter` |
| `gpu` | `LoadSource` | the job table counts of the queue (`queue_loads`) |

```python
from dishka import Scope, provide
from launchwright.kernel import Provider
from launchwright.llm import FailoverAction, FailoverInput, FailoverPolicy, default_failover


def stop_at_blank(inp: FailoverInput) -> FailoverAction:
    return ("stop", 0) if inp.err.kind == "blank" else default_failover(inp)


class PodcastFailover(Provider):
    name = "podcasts-failover"
    requires = ("llm",)
    scope = Scope.APP

    @provide
    def failover(self) -> FailoverPolicy:
        return stop_at_blank
```

### Joining a Transaction {#joining-a-transaction}

A service method that writes takes an optional executor: `{ tx }` in TypeScript and `conn=` in
Python. With it, the method runs its statements in the transaction of the caller, and a nested
transaction becomes a savepoint. A rollback of the caller removes every row. Without it, the
method opens its own transaction, as before. `WriteOptions` of `@launchwrighthq/db` is the type of
the option.

```ts
import { AUDIT } from '@launchwrighthq/audit';
import { APPROVALS } from '@launchwrighthq/approvals';
import { DB } from '@launchwrighthq/db';

await app.get(DB).transaction(async (tx) => {
  const request = await app.get(APPROVALS).request('episodes.publish', { id }, actor, { tx });
  await app.get(AUDIT).record({ actor, action: 'episodes.submit', entity: 'episodes', entityId: id, before: null, after: request, tenantId }, { tx });
});
```

A Python writer takes a psycopg `AsyncConnection`, and the outbox also takes a SQLAlchemy
connection or session:

```python
async with await psycopg.AsyncConnection.connect(url) as conn:
    await ledger.record(row, conn=conn)
    await write_outbox(conn, OutboxEvent("episodes.episode.published", {"id": episode_id}))
```

A service of a module uses `withTx` of `@launchwrighthq/db` to accept the option. The first line of
the method calls the method again on a view of the service whose Db is `tx`, so the reads of the
method run in the transaction too:

```ts
async rename(id: string, name: string, opts: WriteOptions = {}): Promise<Show> {
  if (opts.tx) return withTx(this, opts.tx).rename(id, name);
  // ... queries through this.db
}
```

A check that another service makes, such as `rbac.can`, reads outside the transaction. With
PGlite, which runs one statement at a time, call such a service before the transaction or pass it
the same `tx`.

The event of a write joins the same transaction. The method passes its executor to the event bus:
`app.events.emit(event, payload, { tx })` in TypeScript, and `events.emit(event, payload,
conn=conn)` in Python. With the `queue` outbox, the event row commits or rolls back with your
rows. Without a transport, the in-process handlers run after your transaction commits, and never
after a rollback:

```ts
async rename(id: string, name: string, opts: WriteOptions = {}): Promise<Show> {
  if (opts.tx) return withTx(this, opts.tx).rename(id, name);
  const [row] = await this.db.update(shows).set({ name }).where(eq(shows.id, id)).returning();
  await this.events?.emit(showRenamed, { showId: id, name }, { tx: this.db });
  return row;
}
```

`Db.afterCommit(fn)` of `@launchwrighthq/db` is the hook behind it. In a transaction, it keeps `fn`
until the outermost commit, and a rollback, or the rollback of the savepoint that holds the call,
drops it. Outside a transaction, it runs `fn` at once. A failed `fn` makes `transaction()` throw
`db.after_commit` after the commit, so your rows stay committed. The test database of
`@launchwrighthq/db/testing` runs each test in a transaction that never commits, so there a
`db.transaction()` of the test acts as the outermost commit.

In Python, `launchwright.db` adds the commit hook of a SQLAlchemy `AsyncConnection` on psycopg, an
`AsyncSession` or a `Session` when it is imported. A psycopg connection has no commit hook, so an in-process `emit`
with one throws `kernel.event.executor`. A handler that fails after the commit is logged as
`kernel.event.handler`. `await events.settled()` waits for the handlers that a commit started.

A Python store that opens its own connection takes an injected `connect`, for example a pool. The
guard `tools/tests/guards/repo/direct-connect.test.mts` fails on a module file that calls
`psycopg ... connect(` with no `connect` parameter, or builds a `pg` pool outside `db`.

## Resolving Services {#resolving-services}

`app.get(token)` gives the service. `app.has(token)` tells whether a binding exists, which is how
optional modules work. The `http` module reads `HTTP_GUARDS` only when `app.has(HTTP_GUARDS)` is
true:

```ts
const feed = app.get(FEED);
const guards = app.has(HTTP_GUARDS) ? app.get(HTTP_GUARDS) : [];
```

`app.getOr(token, fallback)` does the same in one call. It returns `fallback` when the token has no
binding:

```ts
const guards = app.getOr(HTTP_GUARDS, []);
```

`get` is synchronous. A factory cannot await. Work that needs I/O goes into the `boot()` of a
provider, as the cache manager does when it builds its drivers.

### Resolution Errors {#resolution-errors}

Each failure is a `LaunchwrightError` with a code:

| Code | Cause | Message |
|---|---|---|
| `kernel.unbound` | No binding for the token. | `No binding for token "podcasts.feed". Bind it in a provider's register().` |
| `kernel.cycle` | A factory resolves a token that is already being built. | `Circular dependency: A -> B -> A` with the token names. |
| `kernel.resolve` | A factory threw an error that is not a `LaunchwrightError`. | `Cannot build "podcasts.feed": <message>` with the error as `cause`. |
| `kernel.module.not_in_app` | The app runs one app of the `apps` section, and the token belongs to a project module that the app does not start. | The message names the key `apps.<app>.modules`. |

A factory that throws a `LaunchwrightError` keeps its own code. An app starts the modules that it
lists and each module that one of them requires. `createApp` refuses a started module with no
passed provider with a `BootError` of the same code `kernel.module.not_in_app`, before any `get`.
[Providers](providers.md#providers-of-one-app) covers the app list.

### Listing the Bindings {#listing-the-bindings}

`app.bindings()` lists each token with its lifetime and the module that bound it last. It answers
the question of which provider won a token. A decorated token also has `decoratedBy`, the binder of
each decorator in call order. This call lists the binding of the feed service in
`podcasts` after boot:

```ts
app.bindings().filter((b) => b.token === 'podcasts.feed');
```

```text
[ { token: 'podcasts.feed', lifetime: 'singleton', boundBy: 'podcasts' } ]
```

## Disposing Services {#disposing-services}

A container tracks each instance that it builds. `dispose()` calls the `dispose()` method of each
such instance, in reverse creation order, and skips an instance that has none. It collects the
errors, finishes the loop and then throws one `kernel.dispose` error.

A scope disposes its own instances. The `http` module calls `dispose()` of the request scope after
each response. The app disposes the singletons in `shutdown()`, after the `shutdown()` of the
providers. A service that holds a connection offers `dispose()` and needs no other hook.

## Testing {#testing}

`createContainer()` gives a bare container, with no providers and no config. Use it for a service
with plain dependencies. This test checks the scope rule of `LISTENER`:

```ts
import { createContainer, token } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';

const LISTENER = token<{ n: number }>('podcasts.listener');

describe('LISTENER', () => {
  it('builds one listener for each scope', () => {
    let built = 0;
    const root = createContainer();
    root.scoped(LISTENER, () => ({ n: ++built }));
    const first = root.createScope();
    const second = root.createScope();
    expect(first.get(LISTENER)).toBe(first.get(LISTENER));
    expect(first.get(LISTENER)).not.toBe(second.get(LISTENER));
  });
});
```

A test of a provider uses `createApp` and shuts the app down in `afterEach`. Replace a dependency
through the container, never with `vi.mock`:

```ts
import { createApp, type App, token } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';

const FEED_TTL = token<number>('podcasts.feed-ttl');

describe('app bindings', () => {
  let app: App;

  afterEach(async () => {
    await app.shutdown();
  });

  it('keeps the later binding of a token', () => {
    app = createApp({ providers: [], config: {} });
    app.instance(FEED_TTL, 30_000);
    app.instance(FEED_TTL, 60_000);
    expect(app.get(FEED_TTL)).toBe(60_000);
    expect(app.bindings().filter((b) => b.token === 'podcasts.feed-ttl')).toEqual([
      { token: 'podcasts.feed-ttl', lifetime: 'instance', boundBy: 'app' },
    ]);
  });
});
```

## Reference {#reference}

- [Module kernel](../reference/modules/kernel.md): the exports and the `kernel` config section.
- [Providers](providers.md): where a service is bound and started.
- [Drivers and Contracts](drivers-contracts.md): the `Manager`, a service that holds drivers.
- [Request Lifecycle](request-lifecycle.md): the request scope in a running server.
- [TypeScript and Python](typescript-python.md): the container of the Python kernel.
