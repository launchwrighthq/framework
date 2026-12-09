// The part of the Playwright API that the parity check calls. `@playwright/test` is an optional
// peer, so the package declares the shapes itself: a project without Playwright still reads the
// types of the package root. A `Browser` of Playwright fits `Browser` here as it is.

/** A network request of a page. */
export interface Request {
  resourceType(): string;
  url(): string;
}

/** A request that a route handler holds. */
export interface Route {
  request(): Request;
  abort(): Promise<void>;
  fallback(): Promise<void>;
  continue(): Promise<void>;
}

/** A line of the page console. */
export interface ConsoleMessage {
  type(): string;
  text(): string;
  location(): { url: string };
}

export interface Page {
  goto(url: string, options: { waitUntil: 'load' }): Promise<unknown>;
  evaluate(expression: string): Promise<unknown>;
  screenshot(options: { fullPage: boolean; animations: 'disabled' }): Promise<Uint8Array>;
  waitForTimeout(ms: number): Promise<void>;
  on(event: 'console', listener: (message: ConsoleMessage) => void): unknown;
  on(event: 'pageerror', listener: (error: Error) => void): unknown;
}

/** A cookie of the storage state of a context. */
export interface ContextCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  /** Seconds since the epoch, or -1 for a session cookie. */
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite: 'Strict' | 'Lax' | 'None';
}

export interface BrowserContextOptions {
  viewport: { width: number; height: number };
  deviceScaleFactor: number;
  reducedMotion: 'reduce';
  colorScheme: 'light';
  locale: string;
  timezoneId: string;
  javaScriptEnabled: boolean;
  storageState?: { cookies: ContextCookie[]; origins: [] };
}

export interface BrowserContext {
  addInitScript(script: string): Promise<unknown>;
  route(url: string | ((url: URL) => boolean), handler: (route: Route) => unknown): Promise<unknown>;
  newPage(): Promise<Page>;
  close(): Promise<void>;
  on(event: 'request' | 'requestfinished' | 'requestfailed', listener: (request: Request) => void): unknown;
}

export interface Browser {
  newContext(options: BrowserContextOptions): Promise<BrowserContext>;
  close(): Promise<void>;
}

/** The part of the `@playwright/test` module that launches Chromium. */
export interface Playwright {
  chromium: { launch(options: { headless: boolean }): Promise<Browser> };
}
