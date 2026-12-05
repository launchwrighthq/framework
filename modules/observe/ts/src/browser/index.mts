// The public API of @launchwrighthq/observe/browser: error reporting in the page. It imports no
// Node module and no kernel code.
export { REDACTED, redact } from '../services/redact.mts';
export { cutUrl, cutUrlsIn, DROPPED_KEYS, SCRUBBED, scrubString, scrubValue } from '../services/scrub.mts';
export {
  type Breadcrumb,
  BROWSER_CLIENT,
  browserEnvelope,
  type BrowserDsn,
  type BrowserErrorEvent,
  browserExceptionChain,
  type BrowserFrame,
  parseBrowserDsn,
  parseBrowserStack,
  scrubBrowserEvent,
} from './services/envelope.mts';
export {
  BrowserErrorReporter,
  type BrowserFetch,
  type BrowserReporterOptions,
  type CaptureContext,
  type ErrorEventTarget,
  initErrorReporting,
} from './services/reporter.mts';
