# Constant register: protocol and policy values

Date: 2026-12-02
Scope: every TS and Python source constant of `modules/` whose name marks a time, a size, a count
or a limit. This search lists them:

```bash
git grep -nE "^(export )?const [A-Z][A-Z0-9_]*(_MS|_SECONDS|TIMEOUT|LIMIT|_MAX|MAX_|_TTL|TTL_|RETRIES|ATTEMPTS|BATCH|INTERVAL|BUDGET|_CAP|WINDOW|CHUNK|PAGE|_BYTES|DELAY|DEADLINE)[A-Z0-9_]* = [0-9_]+" -- 'modules/*/ts/src/*.mts' ':!*/testing/*'
git grep -nE "^[A-Z][A-Z0-9_]*(_MS|_SECONDS|TIMEOUT|LIMIT|_MAX|MAX_|_TTL|TTL_|RETRIES|ATTEMPTS|BATCH|INTERVAL|BUDGET|_CAP|WINDOW|CHUNK|PAGE|_BYTES|DELAY|DEADLINE)[A-Z0-9_]*(: [a-z]+)? = [0-9_.]+" -- 'modules/*/py/src/*.py' ':!*/testing/*'
```

## Classes

- **protocol**: an outside party fixes the value. Examples are a standard, a supplier API limit,
  a cipher size and a unit such as `DAY_MS`. Another value breaks the exchange, so it stays a
  constant.
- **policy**: the framework chose the value. A project can need another one, so the value is a
  config key with the constant as its default.

A policy row names its config key and the default of that key. `<name>` in a key stands for a
driver entry or a profile. A row with the key `none` is a policy constant that has no key yet.

`tools/tests/guards/repo/constants-register.test.mts` reads this table. For each row it finds
the constant in its file and checks the value. For each key of a TS section, it checks the
default of the key against the "Key default" column.

## Register

| Module | Constant | File | Value | Class | Config key | Key default |
|---|---|---|---|---|---|---|
| abuse | `DOWNLOAD_TIMEOUT_MS` | `modules/abuse/ts/src/commands/abuse.command.mts` | 60000 | policy | none | |
| analytics | `RATE_LIMITED` | `modules/analytics/ts/src/drivers/pixel/tiktok.mts` | 40100 | protocol | | |
| analytics | `HOUR_MS` | `modules/analytics/ts/src/services/stats.mts` | 3600000 | protocol | | |
| analytics | `DAY_MS` | `modules/analytics/ts/src/services/stats.mts` | 86400000 | protocol | | |
| api | `BATCH_MAX` | `modules/api/ts/src/config.mts` | 100 | policy | `api.mcp.batchMax` | 100 |
| api | `URI_MAX` | `modules/api/ts/src/services/oauth.mts` | 2048 | policy | `api.oauth.uriMax` | 2048 |
| api | `METADATA_MAX_BYTES` | `modules/api/ts/src/config.mts` | 65536 | policy | `api.oauth.metadataMaxBytes` | 65536 |
| api | `METADATA_TIMEOUT_MS` | `modules/api/ts/src/config.mts` | 3000 | policy | `api.oauth.metadataTimeoutMs` | 3000 |
| api | `METADATA_FRESH_MS` | `modules/api/ts/src/config.mts` | 3600000 | policy | `api.oauth.metadataFreshMs` | 3600000 |
| api | `TOUCH_MS` | `modules/api/ts/src/config.mts` | 60000 | policy | `api.oauth.grants.touchMs` | 60000 |
| api | `URI_MAX` | `modules/api/ts/src/config.mts` | 2048 | policy | `api.oauth.uriMax` | 2048 |
| approvals | `DEFAULT_LIMIT` | `modules/approvals/ts/src/config.mts` | 50 | policy | `approvals.defaultLimit` | 50 |
| approvals | `SUMMARY_MAX` | `modules/approvals/ts/src/config.mts` | 300 | policy | `approvals.summaryMax` | 300 |
| auth | `STEP_SECONDS` | `modules/auth/ts/src/services/otp.mts` | 30 | protocol | | |
| auth | `SECRET_BYTES` | `modules/auth/ts/src/services/otp.mts` | 20 | protocol | | |
| auth | `OIDC_COOKIE_SECONDS` | `modules/auth/ts/src/config.mts` | 600 | policy | `auth.oidcCookieSeconds` | 600 |
| auth | `LINK_CSRF_SECONDS` | `modules/auth/ts/src/config.mts` | 3600 | policy | `auth.linkCsrfSeconds` | 3600 |
| auth | `APP_VERSION_MAX` | `modules/auth/ts/src/services/devices.mts` | 40 | policy | none | |
| auth | `SESSION_IDLE_MS` | `modules/auth/py/src/launchwright/auth/services/sessions.py` | 604800000 | policy | `auth.sessions.idleMs` | 604800000 |
| auth | `IMPERSONATION_IDLE_MS` | `modules/auth/py/src/launchwright/auth/services/sessions.py` | 1800000 | policy | `auth.impersonation.idleMs` | 1800000 |
| ci | `KILL_GRACE_MS` | `modules/ci/ts/src/services/process.mts` | 2000 | policy | none | |
| ci | `CAPTURE_TIMEOUT_MS` | `modules/ci/ts/src/services/process.mts` | 60000 | policy | none | |
| ci | `STEP_TIMEOUT_MINUTES` | `modules/ci/ts/src/services/runner.mts` | 360 | protocol | | |
| ci | `DEPLOY_TIMEOUT_MINUTES` | `modules/ci/ts/src/services/deploy-workflow.mts` | 60 | policy | none | |
| ci | `BUILD_TIMEOUT_MS` | `modules/ci/ts/src/services/shims.mts` | 3600000 | policy | none | |
| client | `PUSH_COOLOFF_MS` | `modules/client/ts/src/services/push-ask.mts` | 1209600000 | policy | none | |
| client | `QA_SESSION_TIMEOUT_MS` | `modules/client/ts/src/services/qa-persona.mts` | 10000 | policy | none | |
| client | `CONTINUATION_ROUTE_MAX` | `modules/client/ts/src/services/deep-links.mts` | 512 | policy | none | |
| client | `START_PARAM_MAX` | `modules/client/ts/src/services/deep-links.mts` | 64 | protocol | | |
| config | `DEFAULT_REFRESH_MS` | `modules/config/ts/src/services/shapes.mts` | 30000 | policy | `config.refreshMs` | 30000 |
| console | `RESULT_MAX_BYTES` | `modules/console/ts/src/services/queue-rules.mts` | 65536 | policy | none | |
| db | `DELETE_CHUNK` | `modules/db/ts/src/services/chunked-delete.mts` | 1000 | policy | none | |
| db | `RENDER_TIMEOUT_MS` | `modules/db/ts/src/services/tables-py.mts` | 120000 | policy | none | |
| db | `CHILD_TIMEOUT_MS` | `modules/db/ts/src/services/child.mts` | 600000 | policy | none | |
| db | `PAGE_SIZE_MAX` | `modules/db/ts/src/services/page.mts` | 200 | policy | none | |
| db | `PAGE_SIZE_MAX` | `modules/db/py/src/launchwright/db/services/page.py` | 200 | policy | none | |
| db | `INT4_MAX` | `modules/db/ts/src/services/lock-classes.mts` | 2147483647 | protocol | | |
| db | `PURGE_CHUNK` | `modules/db/ts/src/services/soft-delete.mts` | 1000 | policy | none | |
| db | `PURGE_CHUNK` | `modules/db/py/src/launchwright/db/services/soft_delete.py` | 1000 | policy | none | |
| deploy | `LOCK_TIMEOUT_MS` | `modules/deploy/ts/src/services/run-record.mts` | 7200000 | policy | none | |
| deploy | `HOLD_MAX_MINUTES` | `modules/deploy/ts/src/services/scale-hold.mts` | 45 | policy | none | |
| deploy | `TERRAFORM_TIMEOUT_MS` | `modules/deploy/ts/src/services/terraform.mts` | 3600000 | policy | none | |
| dev | `CLOSE_WAIT_MS` | `modules/dev/ts/src/commands/tunnel.command.mts` | 10000 | policy | none | |
| dev | `WAIT_SECONDS` | `modules/dev/ts/src/services/test-services.mts` | 30 | policy | none | |
| dev | `LOCK_WAIT_MS` | `modules/dev/ts/src/services/test-services.mts` | 120000 | policy | none | |
| dev | `COMPOSE_TIMEOUT_MS` | `modules/dev/ts/src/services/compose.mts` | 900000 | policy | none | |
| dev | `FLEET_TIMEOUT_MS` | `modules/dev/ts/src/services/fleet-runner.mts` | 600000 | policy | none | |
| dev | `BEFORE_TIMEOUT_MS` | `modules/dev/ts/src/services/before.mts` | 1800000 | policy | none | |
| dev | `CODE_WATCH_DEBOUNCE_MS` | `modules/dev/ts/src/services/fleet-watch.mts` | 10000 | policy | none | |
| dev | `LOG_ROTATE_BYTES` | `modules/dev/ts/src/services/surface-logs.mts` | 10485760 | policy | none | |
| dev | `GIT_TIMEOUT_MS` | `modules/dev/ts/src/services/git-config.mts` | 60000 | policy | none | |
| dev | `PS_TIMEOUT_MS` | `modules/dev/ts/src/services/process.mts` | 10000 | policy | none | |
| dev | `KILL_AFTER_MS` | `modules/dev/ts/src/services/run-guard.mts` | 10000 | policy | none | |
| dev | `DEFAULT_RELOAD_TIMEOUT_MS` | `modules/dev/ts/src/services/reload-request.mts` | 300000 | policy | none | |
| dev | `RELOAD_SLACK_MS` | `modules/dev/ts/src/services/reload-request.mts` | 600000 | policy | none | |
| dev | `CONTROL_STOP_MS` | `modules/dev/ts/src/services/fleet.mts` | 60000 | policy | none | |
| dev | `RELEASE_WAIT_MS` | `modules/dev/ts/src/services/fleet.mts` | 240000 | policy | none | |
| dev | `RUN_STOP_WAIT_MS` | `modules/dev/ts/src/services/fleet.mts` | 30000 | policy | none | |
| edge | `BUNNY_MAX_TTL_SECONDS` | `modules/edge/ts/src/drivers/signedUrl/bunny.mts` | 604800 | policy | `<bunny signedUrl provider>.signedUrl.maxTtlSeconds` | 604800 |
| edge | `BATCH_BYTES` | `modules/edge/ts/src/drivers/staticSite/cloudflare.mts` | 52428800 | protocol | | |
| edge | `TIMEOUT_MS` | `modules/edge/ts/src/services/probe.mts` | 15000 | policy | none | |
| edge | `DAY_MS` | `modules/edge/ts/src/services/retention.mts` | 86400000 | protocol | | |
| env | `ENGINE_TIMEOUT_MS` | `modules/env/ts/src/commands/env.command.mts` | 60000 | policy | none | |
| gpu | `DEV_RESUME_GRACE_SECONDS` | `modules/gpu/ts/src/services/dev-fleet.mts` | 900 | policy | none | |
| gpu | `UPDATE_TIMEOUT` | `modules/gpu/py/src/launchwright/gpu/commands/host_command.py` | 1800.0 | policy | none | |
| gpu | `PROBE_TIMEOUT_SECONDS` | `modules/gpu/py/src/launchwright/gpu/agent/services/readiness.py` | 5.0 | policy | none | |
| gpu | `CALL_URL_SECONDS` | `modules/gpu/py/src/launchwright/gpu/broker/services/broker.py` | 3600 | policy | none | |
| gpu | `TIMEOUT_SECONDS` | `modules/gpu/py/src/launchwright/gpu/agent/services/vram.py` | 10 | policy | none | |
| gpu | `TORCH_TTL_SECONDS` | `modules/gpu/py/src/launchwright/gpu/agent/services/vram.py` | 60.0 | policy | none | |
| gpu-image | `HEALTH_INTERVAL` | `modules/gpu-image/py/src/launchwright/gpu_image/commands/gpu_command.py` | 2.0 | policy | none | |
| gpu-image | `RESTART_TIMEOUT` | `modules/gpu-image/py/src/launchwright/gpu_image/commands/gpu_command.py` | 300.0 | policy | none | |
| gpu-image | `CONTAINER_TIMEOUT` | `modules/gpu-image/py/src/launchwright/gpu_image/drivers/docker/cli.py` | 120.0 | policy | none | |
| gpu-image | `CALL_TIMEOUT` | `modules/gpu-image/py/src/launchwright/gpu_image/drivers/docker/cli.py` | 300.0 | policy | none | |
| gpu-image | `TRANSFER_TIMEOUT` | `modules/gpu-image/py/src/launchwright/gpu_image/drivers/docker/cli.py` | 14400.0 | policy | none | |
| gpu-image | `DEFAULT_HEALTH_SECONDS` | `modules/gpu-image/py/src/launchwright/gpu_image/services/overlay.py` | 180.0 | policy | `gpu-image.host.healthSeconds` (Python only) | 180.0 |
| gpu-image | `TIMEOUT_SECONDS` | `modules/gpu-image/py/src/launchwright/gpu_image/services/registry.py` | 30.0 | policy | none | |
| harness | `ENGINE_TIMEOUT_MS` | `modules/harness/ts/src/services/engine.mts` | 600000 | policy | none | |
| http | `UNSIZED_MAX_IN_FLIGHT` | `modules/http/ts/src/services/sizing.mts` | 256 | policy | `http.admission.classes.<default class>.maxInFlight` | 256 |
| http | `UNLIMITED` | `modules/http/ts/src/services/sizing.mts` | 1152921504606846976 | protocol | | |
| http | `DEFAULT_MAX_BYTES` | `modules/http/py/src/launchwright/http/services/safe_fetch.py` | 10485760 | policy | none | |
| i18n | `DEFAULT_BATCH` | `modules/i18n/ts/src/services/translate.mts` | 40 | policy | `i18n.translateBatch` | 40 |
| lab | `SLUG_MAX` | `modules/lab/ts/src/services/names.mts` | 48 | policy | none | |
| lab | `SLUG_MAX` | `modules/lab/py/src/launchwright/lab/services/models.py` | 48 | policy | none | |
| lab | `BODY_LIMIT` | `modules/lab/ts/src/services/server-handler.mts` | 1000000 | policy | none | |
| llm | `PRICE_PAGE_MAX` | `modules/llm/ts/src/console/http/prices.mts` | 500 | policy | none | |
| llm | `COUNT_CAP` | `modules/llm/ts/src/store/services/calls.mts` | 10000 | policy | none | |
| lora | `DEFAULT_LIMIT` | `modules/lora/ts/src/services/catalog.mts` | 50 | policy | none | |
| lora | `DEFAULT_LIMIT` | `modules/lora/py/src/launchwright/lora/services/catalog.py` | 50 | policy | none | |
| lora | `VERSION_ATTEMPTS` | `modules/lora/ts/src/services/catalog.mts` | 3 | policy | none | |
| lora | `VERSION_ATTEMPTS` | `modules/lora/py/src/launchwright/lora/services/catalog.py` | 3 | policy | none | |
| lora | `TIMEOUT_SECONDS` | `modules/lora/py/src/launchwright/lora/services/url_blobs.py` | 600.0 | policy | none | |
| lora | `MAX_CAPTION` | `modules/lora/py/src/launchwright/lora/services/dataset.py` | 2000 | policy | none | |
| monitoring | `COMMAND_TIMEOUT_MS` | `modules/monitoring/ts/src/drivers/target/local.mts` | 900000 | policy | `monitoring.targets.drivers.<local>.commandTimeoutMs` | 900000 |
| notify | `SUBJECT_MAX` | `modules/notify/ts/src/drivers/channel/email.mts` | 120 | policy | `notify.drivers.<email channel>.subjectMax` | 120 |
| notify | `TELEGRAM_MAX_TEXT` | `modules/notify/ts/src/drivers/channel/telegram.mts` | 4096 | protocol | | |
| notify | `DAY_MS` | `modules/notify/ts/src/services/time.mts` | 86400000 | protocol | | |
| notify | `RELEASE_CHUNK` | `modules/notify/ts/src/services/campaigns.mts` | 1000 | policy | `notify.campaigns.releaseChunk` | 1000 |
| notify | `CONTENT_MAX` | `modules/notify/ts/src/drivers/channel/discord.mts` | 2000 | protocol | | |
| notify | `DESCRIPTION_MAX` | `modules/notify/ts/src/drivers/channel/discord.mts` | 4096 | protocol | | |
| notify | `TITLE_MAX` | `modules/notify/ts/src/drivers/channel/discord.mts` | 256 | protocol | | |
| observe | `DEFAULT_MAX_PENDING_BATCHES` | `modules/observe/ts/src/services/send-queue.mts` | 10 | policy | `observe.maxPendingBatches` | 10 |
| observe | `QUEUE_MAX` | `modules/observe/ts/src/browser/services/reporter.mts` | 10 | policy | none | |
| observe | `DRAIN_SECONDS` | `modules/observe/py/src/launchwright/observe/services/capture.py` | 5.0 | policy | none | |
| observe | `DEFAULT_MAX_LINES` | `modules/observe/py/src/launchwright/observe/services/batch.py` | 10000 | policy | `observe.log.drivers.<datadog or victorialogs>.maxLines (Python only)` | 10000 |
| observe | `FLUSH_DEADLINE_S` | `modules/observe/py/src/launchwright/observe/services/batch.py` | 5.0 | policy | none | |
| ops | `DAY_MS` | `modules/ops/ts/src/drivers/cost/static.mts` | 86400000 | protocol | | |
| ops | `HOUR_MS` | `modules/ops/ts/src/drivers/cost/hetzner.mts` | 3600000 | protocol | | |
| ops | `TELEGRAM_TEXT_LIMIT` | `modules/ops/ts/src/status/services/message.mts` | 4096 | protocol | | |
| ops | `DAY_MS` | `modules/ops/ts/src/drivers/status/redis-cloud.mts` | 86400000 | protocol | | |
| ops | `DAY_MS` | `modules/ops/ts/src/services/period.mts` | 86400000 | protocol | | |
| ops | `DAY_MS` | `modules/ops/ts/src/drivers/cost/contabo.mts` | 86400000 | protocol | | |
| payments | `TOKEN_TTL_S` | `modules/payments/ts/src/drivers/payment/app-store.mts` | 1200 | protocol | | |
| payments | `VOID_LOOKBACK_MS` | `modules/payments/ts/src/drivers/payment/google-play.mts` | 86400000 | policy | `payments.drivers.<google-play>.voidLookbackMs` | 86400000 |
| payments | `HOUR_MS` | `modules/payments/ts/src/config.mts` | 3600000 | protocol | | |
| payments | `DEFAULT_TIMEOUT_MS` | `modules/payments/ts/src/services/provider-http.mts` | 15000 | policy | none | |
| payments | `DAY_MS` | `modules/payments/ts/src/services/payment-rules.mts` | 86400000 | protocol | | |
| payments | `HOUR_MS` | `modules/payments/ts/src/services/payment-rules.mts` | 3600000 | protocol | | |
| payments | `STARS_MAX_SUBSCRIPTION` | `modules/payments/ts/src/drivers/payment/telegram-stars.mts` | 10000 | protocol | | |
| proxy | `MAX_PAGES` | `modules/proxy/ts/src/drivers/proxy/webshare.mts` | 100 | policy | `proxy.profiles.<webshare profile>.maxPages` | 100 |
| proxy | `REASON_MAX` | `modules/proxy/ts/src/services/pool.mts` | 500 | policy | none | |
| proxy | `DEFAULT_PROBE_TIMEOUT_MS` | `modules/proxy/ts/src/services/probe.mts` | 10000 | policy | `proxy.profiles.<name>.probeTimeoutMs` | 10000 |
| proxy | `DEFAULT_PROBE_TIMEOUT_MS` | `modules/proxy/py/src/launchwright/proxy/services/probe.py` | 10000 | policy | `proxy.profiles.<name>.probeTimeoutMs` | 10000 |
| qa | `CHECK_TIMEOUT_MS` | `modules/qa/ts/src/http/session.mts` | 10000 | policy | none | |
| queue | `CLEANUP_CHUNK` | `modules/queue/ts/src/services/cleanup.mts` | 1000 | policy | none | |
| queue | `CLEANUP_CHUNK` | `modules/queue/py/src/launchwright/queue/services/cleanup.py` | 1000 | policy | none | |
| queue | `CHECK_LEASE_MS` | `modules/queue/ts/src/services/reconcile.mts` | 300000 | policy | `queue.effects.checkLeaseMs` | 300000 |
| queue | `CHECK_LEASE_MS` | `modules/queue/py/src/launchwright/queue/services/reconcile.py` | 300000 | policy | `queue.effects.checkLeaseMs` | 300000 |
| queue | `ORPHAN_MS` | `modules/queue/ts/src/services/reconcile.mts` | 600000 | policy | `queue.effects.orphanSeconds` | 600 |
| queue | `ORPHAN_SECONDS` | `modules/queue/py/src/launchwright/queue/services/reconcile.py` | 600 | policy | `queue.effects.orphanSeconds` | 600 |
| queue | `MAX_BATCHES` | `modules/queue/py/src/launchwright/queue/services/relay.py` | 50 | policy | `queue.outbox.relayMaxBatches` | 50 |
| queue | `DEFAULT_LEASE_MS` | `modules/queue/ts/src/services/outbox.mts` | 60000 | policy | `queue.outbox.leaseMs` | 60000 |
| queue | `DEFAULT_LEASE_MS` | `modules/queue/py/src/launchwright/queue/services/outbox.py` | 60000 | policy | `queue.outbox.leaseMs` | 60000 |
| queue | `DEFAULT_MAX_ATTEMPTS` | `modules/queue/ts/src/services/job.mts` | 5 | policy | `queue.maxAttempts` | 5 |
| queue | `DEFAULT_MAX_ATTEMPTS` | `modules/queue/py/src/launchwright/queue/services/job.py` | 5 | policy | `queue.maxAttempts` | 5 |
| queue | `SQS_MAX_DELAY_MS` | `modules/queue/ts/src/services/sqs-config.mts` | 900000 | protocol | | |
| queue | `SQS_MAX_VISIBILITY_S` | `modules/queue/ts/src/drivers/queue/sqs.mts` | 43200 | protocol | | |
| queue | `POLL_SLICE_MS` | `modules/queue/ts/src/drivers/queue/rabbitmq.mts` | 100 | policy | none | |
| queue | `MAX_RESULT_BYTES` | `modules/queue/ts/src/drivers/queue/contract.mts` | 65536 | policy | none | |
| queue | `MAX_RESULT_BYTES` | `modules/queue/py/src/launchwright/queue/drivers/queue/contract.py` | 65536 | policy | none | |
| queue | `MAX_EFFECT_RESULT_BYTES` | `modules/queue/ts/src/services/effects.mts` | 65536 | policy | none | |
| queue | `MAX_EFFECT_RESULT_BYTES` | `modules/queue/py/src/launchwright/queue/services/effects.py` | 65536 | policy | none | |
| queue | `MAX_PAGE_LIMIT` | `modules/queue/py/src/launchwright/queue/services/effect_page.py` | 500 | policy | none | |
| release | `SHELL_TIMEOUT_MS` | `modules/release/ts/src/services/release.mts` | 7200000 | policy | none | |
| release | `GIT_TIMEOUT_MS` | `modules/release/ts/src/services/git.mts` | 300000 | policy | none | |
| renderer | `DEFAULT_MAX_DIMENSION` | `modules/renderer/ts/src/drivers/raster/contract.mts` | 4096 | policy | `renderer.raster.drivers.<name>.maxDimension` | 4096 |
| secrets | `NONCE_BYTES` | `modules/secrets/ts/src/services/sealed-box.mts` | 12 | protocol | | |
| secrets | `TAG_BYTES` | `modules/secrets/ts/src/services/sealed-box.mts` | 16 | protocol | | |
| secrets | `KEY_BYTES` | `modules/secrets/ts/src/services/sealed-box.mts` | 32 | protocol | | |
| secrets | `BLOCK_BYTES` | `modules/secrets/ts/src/services/sealed-box.mts` | 32 | protocol | | |
| secrets | `MAX_DERIVED_BYTES` | `modules/secrets/ts/src/services/sealed-box.mts` | 8160 | protocol | | |
| secrets | `IV_BYTES` | `modules/secrets/ts/src/services/legacy-box.mts` | 12 | protocol | | |
| secrets | `TAG_BYTES` | `modules/secrets/ts/src/services/legacy-box.mts` | 16 | protocol | | |
| secrets | `KEY_BYTES` | `modules/secrets/ts/src/services/legacy-box.mts` | 32 | protocol | | |
| secrets | `KEY_BYTES` | `modules/secrets/ts/src/services/sealed-keys.mts` | 32 | protocol | | |
| secrets | `KEY_BYTES` | `modules/secrets/py/src/launchwright/secrets/services/sealed_keys.py` | 32 | protocol | | |
| secrets | `NONCE_BYTES` | `modules/secrets/py/src/launchwright/secrets/services/sealed_box.py` | 12 | protocol | | |
| secrets | `TAG_BYTES` | `modules/secrets/py/src/launchwright/secrets/services/sealed_box.py` | 16 | protocol | | |
| secrets | `BLOCK_BYTES` | `modules/secrets/py/src/launchwright/secrets/services/sealed_box.py` | 32 | protocol | | |
| secrets | `MAX_DERIVED_BYTES` | `modules/secrets/py/src/launchwright/secrets/services/sealed_box.py` | 8160 | protocol | | |
| secrets | `REFRESH_MS` | `modules/secrets/ts/src/drivers/store/infisical.mts` | 60000 | policy | `secrets.drivers.<infisical store>.refreshMs` | 60000 |
| secrets | `REFRESH_SECONDS` | `modules/secrets/py/src/launchwright/secrets/drivers/store/infisical.py` | 60 | policy | `secrets.drivers.<infisical store>.refreshMs` | 60000 |
| secrets | `RESEAL_TIMEOUT_MS` | `modules/secrets/ts/src/services/reseal-plan.mts` | 3600000 | policy | none | |
| secrets | `REFRESH_MS` | `modules/secrets/ts/src/services/instance-credentials.mts` | 300000 | policy | none | |
| secrets | `DEFAULT_BATCH_SIZE` | `modules/secrets/py/src/launchwright/secrets/services/reseal_store.py` | 1000 | policy | none | |
| secrets | `TIMEOUT_SECONDS` | `modules/secrets/py/src/launchwright/secrets/services/aws.py` | 10.0 | policy | none | |
| storage | `COPY_LIMIT` | `modules/storage/ts/src/drivers/storage/s3.mts` | 5368709120 | protocol | | |
| storage | `COPY_LIMIT` | `modules/storage/py/src/launchwright/storage/drivers/storage/s3.py` | 5368709120 | protocol | | |
| storage | `DEFAULT_STORAGE_TIMEOUT_MS` | `modules/storage/ts/src/services/s3-config.mts` | 30000 | policy | `storage.drivers.<name>.timeoutMs` | 30000 |
| storage | `STREAM_CHUNK` | `modules/storage/py/src/launchwright/storage/drivers/storage/contract.py` | 1048576 | policy | none | |
| telegram | `HASH_TTL_MS` | `modules/telegram/ts/src/menu/services/menu-sync.mts` | 31536000000 | policy | none | |
| telegram | `MENU_LIMIT` | `modules/telegram/ts/src/menu/services/menu-sync.mts` | 100 | protocol | | |
| telegram | `HASH_TTL_MS` | `modules/telegram/ts/src/menu/services/profile-sync.mts` | 31536000000 | policy | none | |
| telegram | `RECORD_TTL_MS` | `modules/telegram/ts/src/menu/services/release-sync.mts` | 31536000000 | policy | none | |
| telegram | `STARTAPP_MAX_LENGTH` | `modules/telegram/ts/src/miniapp/services/startapp.mts` | 512 | protocol | | |
| telegram | `DEFAULT_WEBHOOK_MAX_IN_FLIGHT` | `modules/telegram/ts/src/engine/services/runtime.mts` | 32 | policy | `telegram.webhook.maxInFlight` | 32 |
| telegram | `DEFAULT_INIT_DATA_MAX_AGE_SEC` | `modules/telegram/ts/src/miniapp/services/init-data.mts` | 86400 | policy | `telegram.miniapp.maxAgeSec` | 86400 |
| telegram | `CALLBACK_MAX_BYTES` | `modules/telegram/ts/src/engine/services/callback.mts` | 64 | protocol | | |
| telegram | `DEFAULT_CADENCE_MS` | `modules/telegram/ts/src/engine/services/loader.mts` | 1500 | policy | none | |
| telegram | `DEFAULT_FLOOD_CAP_MS` | `modules/telegram/ts/src/engine/services/loader.mts` | 60000 | policy | none | |
| telegram | `CONFIRM_TTL_MS` | `modules/telegram/ts/src/engine/services/confirm.mts` | 600000 | policy | none | |
| telegram | `DEFAULT_WINDOW_MS` | `modules/telegram/ts/src/services/alert.mts` | 300000 | policy | none | |
| telegram | `DEFAULT_WIZARD_TTL_MS` | `modules/telegram/ts/src/engine/services/router.mts` | 1800000 | policy | none | |
| tenancy | `TENANT_PAGE_MAX` | `modules/tenancy/ts/src/services/tenants.mts` | 200 | policy | none | |
| tenancy | `DAY_MS` | `modules/tenancy/ts/src/config.mts` | 86400000 | protocol | | |
| tunnel | `ATTEMPT_MS` | `modules/tunnel/ts/src/services/readiness.mts` | 10000 | policy | none | |
| tunnel | `KILL_GRACE_MS` | `modules/tunnel/ts/src/services/process.mts` | 3000 | policy | none | |
| tunnel | `EXIT_DRAIN_MS` | `modules/tunnel/ts/src/services/process.mts` | 250 | policy | none | |
| ui | `STALE_SETTLED_MS` | `modules/ui/ts/src/services/stale-reload.mts` | 15000 | policy | none | |
| webhooks | `RETRY_AFTER_CAP_MS` | `modules/webhooks/ts/src/services/attempt.mts` | 86400000 | policy | `webhooks.retryAfterCapMs` | 86400000 |
| webhooks | `DEFAULT_LIMIT` | `modules/webhooks/ts/src/config.mts` | 50 | policy | `webhooks.defaultLimit` | 50 |

## Notes on the classes

- The TS `MAX_BATCHES` of the outbox relay is gone. Config key `queue.outbox.relayMaxBatches`
  holds its value, and the Python constant is the default of the `max_batches` argument.
- `STEP_TIMEOUT_MINUTES` is the longest job time of a GitHub-hosted runner (360 minutes).
- `START_PARAM_MAX`, `STARTAPP_MAX_LENGTH`, `CALLBACK_MAX_BYTES`, `MENU_LIMIT` and the text limits
  of Telegram and Discord are Bot API and webhook limits.
- `TOKEN_TTL_S` is the longest life of an App Store Connect API token: Apple refuses a token that
  expires more than 20 minutes after it is issued.
- `COPY_LIMIT` is the largest object of one S3 `CopyObject` call (5 GiB).
- `UNLIMITED` and the unit constants (`DAY_MS`, `HOUR_MS`) are not limits. They stay constants.
- A policy row with key `none` waits for its key. The register lists 97 such rows.
