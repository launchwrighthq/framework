import { forwardTargets } from '@launchwrighthq/http';
import { defineConfig, envProfiles } from '@launchwrighthq/kernel';
import { statusAppConfig } from '@launchwrighthq/ops';
import { botLanguageColumn, notePages, noteShareRule } from './apps/api/src/domain/audience/extension.mts';
import { requestMagicLink } from './apps/api/src/http/magic-link.mts';

/** The test bot of the fake Bot API. Auth checks Mini App `initData` with the same token. */
export const BOT_TOKEN = '424242:PlaygroundTestTokenAAAAAAAAAAAAAAAA';

/** The manager bot of the fake Bot API: its `managed_bot` updates fill the pool of the partner bots. */
export const MANAGER_TOKEN = '434343:PlaygroundManagerTokenAAAAAAAAAAAA';

/** The fake A/B proof key of the gate, the `test` value of `ABTESTS_SECRET` in env.toml. Env `ABTESTS_SECRET` wins. */
const ABTESTS_TEST_SECRET = 'playground-test-abtests-secret-0123456789abcdef';

/** The fake unsubscribe link key of the gate, the `test` value of `NOTIFY_UNSUBSCRIBE_SECRET` in env.toml. Env `NOTIFY_UNSUBSCRIBE_SECRET` wins. */
const NOTIFY_UNSUBSCRIBE_TEST_SECRET = 'playground-test-unsubscribe-secret-0123456789abcdef';

/** The fake llm profile and its tasks, as env keys. Env keys of the same name win. */
const LLM_TEST_ENV = { LLM_FAKE_DRIVER: 'fake', LLM_FAKE_DEFAULT_MODEL: 'fake-1', LLM_TASK_CHAT_REPLY: 'fake', LLM_TASK_I18N_TRANSLATE: 'fake', LLM_TASK_PARTNERS_LANDINGS: 'fake' };

/** The fake proxy profile and the task `demo`, as env keys. Env keys of the same name win. */
const PROXY_TEST_ENV = { PROXY_FAKE_DRIVER: 'fake', PROXY_TASK_DEMO: 'fake' };

/** The fake home chat and public URL of the status app. Env keys of the same name win. */
const STATUS_TEST_ENV = { STATUS_HOME_CHAT_ID: '-1001234567890', STATUS_APP_URL: 'https://status.playground.test' };

/**
 * The playground: every merged module, with fake or local drivers, so its gate needs no
 * credentials and no network. The test secrets below are fixed test values, not real secrets.
 */
export default defineConfig({
  name: 'playground',
  modules: {
    db: { driver: 'pglite' },
    cache: {},
    queue: {},
    storage: { drivers: { local: { root: '.lw/storage' } } },
    http: { forward: { targets: forwardTargets(process.env) } },
    abuse: {},
    'ai-media': {},
    // GA4 in hybrid mode on the fake ga4 driver: one stream for the web client, one for the Mini App.
    analytics: {
      ga4: {
        mode: 'hybrid',
        tags: {
          web: { measurementId: 'G-PLAYWEB001', surfaces: ['web'], apiSecret: 'playground-test-ga4-web', loader: 'worker' },
          mini: { measurementId: 'G-PLAYMINI01', surfaces: ['mini'], apiSecret: 'playground-test-ga4-mini', loader: 'main', campaign: { source: 'telegram', medium: 'miniapp' } },
        },
        // The server sends the purchase, so the page never counts it a second time.
        events: { purchase: { via: 'server' } },
        default: 'fake',
        drivers: { fake: {} },
      },
    },
    rbac: {},
    stats: {},
    secrets: {
      drivers: { fake: {} },
      sealed: { key: 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=', indexKey: 'AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI=' },
    },
    audit: {},
    api: { title: 'Playground API', versions: { v0: { status: 'retired', replacement: 'v1' } } },
    approvals: {},
    mail: { from: 'Playground <noreply@playground.test>', drivers: { fake: {}, log: {} } },
    auth: {
      secret: 'playground-test-secret-0123456789abcdef',
      methods: { default: 'email-otp', drivers: { 'email-otp': {}, 'magic-link': {}, 'telegram-initdata': { bot: 'brand' } } },
      redirects: { secondFactor: '/two-factor' },
      // Moves the prefix, turns off a route and replaces a handler.
      routes: { prefix: '/account/auth', disable: ['password.sign-in'], replace: { 'magic-link.request': requestMagicLink } },
    },
    // The example registry of `lw example`: each app as a static demo on recorded API answers. The
    // recorder starts examples/server.mts, a booted playground on PGlite with the seeds.
    build: {
      examples: {
        admin: {
          title: 'Admin example',
          kind: 'console',
          app: 'apps/console',
          kit: 'react',
          frame: 'desktop',
          base: '/framework/examples/admin/',
          server: { command: 'node --import tsx examples/server.mts admin', readyPath: '/__example/ready' },
          signIn: '/__example/sign-in',
          // The composer of a new campaign and the page of one seeded partner, which no sidebar link opens.
          routes: ['/broadcasts/new', '/partners/willow-tech'],
        },
        client: {
          title: 'Client example',
          kind: 'client',
          app: 'apps/media',
          kit: 'solid',
          frame: 'phone',
          platforms: ['web', 'telegram', 'pwa'],
          base: '/framework/examples/client/app/',
          // The profile page reads `/me`, outside the default API paths.
          apiPattern: '^/(v1|account|auth|me)(/|$)',
          server: { command: 'node --import tsx examples/server.mts client', readyPath: '/__example/ready' },
          signIn: '/__example/sign-in',
        },
      },
    },
    ci: { gate: [{ name: 'brand', cmd: 'lw brand check' }, { name: 'lab', cmd: 'lw lab check' }, { name: 'stats', cmd: 'lw stats triggers --check' }] },
    i18n: { locales: ['en', 'ru', 'pt-BR'], defaultLocale: 'en' },
    ui: { theme: 'default' },
    // The Mini App signs in through the auth route under `auth.routes.prefix`.
    client: { telegram: { authPath: '/account/auth/telegram/initdata' } },
    // The Python keys of the live GPU settings join the config document, so the console can change them.
    config: { document: 'contracts/config.json', pythonKeys: ['launchwright.gpu.services.keys'] },
    console: { routes: { auth: 'session' } },
    env: { files: ['apps/status/env.toml', 'env.toml'] },
    deploy: {},
    tunnel: { default: 'fake' },
    dev: {},
    edge: {},
    // Three groups on two suppliers of the fake driver, and a limit for the whole environment.
    gpu: {
      planFile: 'deploy/fleet.toml',
      fleet: {
        environment: 'local',
        brokerUrl: 'https://broker.playground.test',
        drivers: {
          fake: {},
          north: { driver: 'fake', offers: [{ priceMinor: 40, gpuName: 'RTX 4090', vramGb: 24 }, { priceMinor: 220, gpuName: 'A100 SXM4', vramGb: 80 }] },
          south: { driver: 'fake', offers: [{ priceMinor: 50, gpuName: 'NVIDIA GeForce RTX 4090', vramGb: 24 }, { priceMinor: 260, gpuName: 'NVIDIA A100 80GB PCIe', vramGb: 80 }] },
        },
      },
      budget: { daily: { USD: 10_000 } },
      limit: { maxGpus: 8 },
    },
    'gpu-image': {},
    harness: {},
    llm: {
      ...envProfiles({ ...LLM_TEST_ENV, ...process.env }, 'LLM', { tasks: ['chat.reply', 'i18n.translate', 'partners.landings'], refs: { API_KEY: 'keyRef' } }),
      prompts: { dir: 'apps/ai/prompts' },
    },
    lora: {},
    monitoring: {},
    // The telegram channel carries the partner broadcasts; a row with a sender goes out through that partner bot.
    notify: {
      drivers: { telegram: { botToken: BOT_TOKEN, endpoint: 'https://bot-api.test' } },
      unsubscribe: { secret: process.env['NOTIFY_UNSUBSCRIBE_SECRET'] ?? NOTIFY_UNSUBSCRIBE_TEST_SECRET, baseUrl: 'https://playground.test' },
    },
    observe: {},
    ops: {},
    // The fake fx source prices EUR on the days that a seed sets only, so a seed can leave a day without a rate.
    payments: { default: 'fake', fx: { sources: ['fake'], drivers: { fake: { rates: { GBP: '0.78', JPY: '150', BTC: '50000', TON: '2.5' } } }, refresh: { enabled: false } } },
    // `lw perf run` starts the production server of the api app, which serves the built client.
    perf: {
      serve: { command: 'PORT=4173 LW_ENV=production node --import tsx apps/api/src/main.mts', ready: 'http://127.0.0.1:4173/status' },
      pages: ['/'],
    },
    proxy: envProfiles({ ...PROXY_TEST_ENV, ...process.env }, 'PROXY', { tasks: ['demo'] }),
    // qa.routes stays off here: the QA world turns it on for the QA API only.
    qa: {
      database: 'playground_qa',
      sessionRoute: '/account/auth/session',
      miniappSessionRoute: '/account/auth/telegram/initdata',
      buildDirs: ['dist/client/client', 'dist/client/mini/client'],
      extensions: ['./qa/extensions/hello.mts'],
      // App boot does not load qa.extensions, so only `lw qa` may see a device of an extension kind.
      device: process.env['PLAYGROUND_QA_HELLO_DEVICE'] === '1' ? { devices: { 'hello-phone': { rig: 'local', kind: 'hello-phone' } } } : {},
    },
    renderer: {},
    seo: {},
    // The partner console host belongs to the default tenant, as the console host of one brand does.
    // The second tenant of `lw db seed tenants` answers on studio.localhost.
    tenancy: { resolve: { order: ['host', 'single'], drivers: { host: { baseDomains: ['playground.test'], hosts: { 'partners.localhost': 'default', 'studio.localhost': 'studio' } } } } },
    webhooks: {},
    weights: {},
    telegram: {
      apiUrl: 'https://bot-api.test',
      webhook: { secret: 'playground-test-webhook-secret-0123456789', baseUrl: 'https://playground.test' },
      bots: { brand: { token: BOT_TOKEN }, manager: { token: MANAGER_TOKEN, manager: true } },
      // The managed bot manager: a partner bot is a managed bot leased to the partner, and opens the Mini App.
      managed: { enabled: true, miniAppUrl: 'https://playground.test/tg/' },
      state: { default: 'memory', drivers: {} },
    },
    // Two fixed Telegram apps that no server knows: the fake Telegram of apps/api answers every call.
    userbots: { apps: { app0: { apiId: 10001, apiHash: 'playground-test-app-hash-0' }, app1: { apiId: 10002, apiHash: 'playground-test-app-hash-1' } } },
    ratelimit: { store: 'memory', policies: { 'notes.write': { limit: 30, window: '1m', by: ['user'] } } },
    // Two levels of friend rewards: 10 % of a payment to the inviter, 5 % to the inviter's inviter.
    referrals: { network: { depth: 2, rates: [1000, 500] }, share: { bot: 'playground_bot' } },
    // The partner console answers on its own host. A `.localhost` name reaches this machine in a browser.
    // Link domains run on the fake domains driver: each sync moves a domain one step towards live.
    partners: { host: 'partners.localhost', domains: { driver: 'fake' } },
    brand: {},
    // The binaries of the integration tests of the playground: the gate, the monitoring stack, the
    // new projects, the QA pass in Chromium and its video measure.
    testing: { binaries: ['bash', 'chrome-headless-shell', 'docker', 'ffmpeg', 'ffmpeg-linux', 'ffprobe', 'git', 'npm', 'python3', 'tar', 'uv'] },
    modals: {},
    abtests: { secret: process.env['ABTESTS_SECRET'] ?? ABTESTS_TEST_SECRET },
    broadcasts: { channels: ['in-app', 'telegram'] },
    lab: {},
    // Shared data outside git on a local store in the git-ignored .lw/: the lab run outputs as a
    // mirror, and the files of data/seed pinned in assets.lock.
    assets: {
      stores: { team: { driver: 'local', root: '.lw/assets-store' } },
      sets: {
        'lab-runs': { paths: ['lab/*/runs'], store: 'team', mode: 'mirror' },
        seed: { paths: ['data/seed'], store: 'team', mode: 'locked' },
      },
    },
    // The product extension points: a source rule, a language column and the page resolver.
    audience: { ownHosts: ['playground.test'], sources: [noteShareRule], languageColumns: [botLanguageColumn], pageEntity: notePages },
  },
  apps: {
    api: { runtime: 'node', path: 'apps/api' },
    client: { runtime: 'web', path: 'apps/client', servedBy: 'api', miniApp: { mount: '/tg/' } },
    console: { runtime: 'web', path: 'apps/console', servedBy: 'api', ssr: false },
    // The media client template: no server render, its own entry, and the app of the client example.
    media: { runtime: 'web', path: 'apps/media', servedBy: 'api', ssr: false },
    ai: { runtime: 'python', path: 'apps/ai' },
    status: { runtime: 'node', path: 'apps/status', modules: ['db', 'queue', 'secrets', 'http', 'telegram', 'observe', 'ops'] },
  },
  drivers: {
    local: { queue: 'postgres', cache: 'memory', storage: 'local', mail: 'fake', secrets: 'fake' },
    production: { queue: 'postgres', cache: 'memory', storage: 'local', mail: 'fake', secrets: 'fake' },
  },
  tables: { audit: { log: 'audit_events' } },
  // The status app of apps/status: the home chat, the owners and its URL come from the keys of apps/status/env.toml.
  // Its Worker key and Alertmanager token turn on the inbound routes, and the URL adds the status receiver of lw monitoring render.
  opsStatus: statusAppConfig({ ...STATUS_TEST_ENV, ...process.env }),
  locales: { default: 'en', supported: ['en', 'ru', 'pt-BR'] },
});
