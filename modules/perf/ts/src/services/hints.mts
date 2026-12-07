// The fix catalogue: one hint id per audit id of the pinned Lighthouse. The lw-perf skill holds one
// section per hint id. A Lighthouse upgrade that adds an audit fails the hint coverage test until
// the audit has its row here.

/** The Lighthouse version that the catalogue covers. It equals the `lighthouse` dependency. */
export const LIGHTHOUSE_VERSION = '13.7.0';

/**
 * The hint ids. The first eleven name a fix family. `metric` is a scored metric, which a finding
 * of another family improves. `info` is an audit that only reports data. `report-only` is an
 * audit outside the performance category, which `lw perf run --all` prints and the skill never fixes.
 */
export const HINT_IDS = [
  'third-party',
  'lcp-image',
  'render-blocking',
  'javascript',
  'images',
  'fonts',
  'layout-shift',
  'document',
  'cache',
  'network-chain',
  'main-thread',
  'metric',
  'info',
  'report-only',
] as const;
export type HintId = (typeof HINT_IDS)[number];

const PERFORMANCE: Record<string, HintId> = {
  'first-contentful-paint': 'metric',
  'largest-contentful-paint': 'metric',
  'speed-index': 'metric',
  'total-blocking-time': 'metric',
  'cumulative-layout-shift': 'metric',
  interactive: 'metric',
  'max-potential-fid': 'metric',
  'screenshot-thumbnails': 'info',
  'final-screenshot': 'info',
  diagnostics: 'info',
  'network-requests': 'info',
  'network-rtt': 'info',
  'network-server-latency': 'info',
  'main-thread-tasks': 'info',
  metrics: 'info',
  'resource-summary': 'info',
  'script-treemap-data': 'info',
  'user-timings': 'info',
  'third-parties-insight': 'third-party',
  'lcp-breakdown-insight': 'lcp-image',
  'lcp-discovery-insight': 'lcp-image',
  'render-blocking-insight': 'render-blocking',
  'unused-css-rules': 'render-blocking',
  'unminified-css': 'render-blocking',
  'unused-javascript': 'javascript',
  'unminified-javascript': 'javascript',
  'duplicated-javascript-insight': 'javascript',
  'legacy-javascript-insight': 'javascript',
  'total-byte-weight': 'javascript',
  'image-delivery-insight': 'images',
  'font-display-insight': 'fonts',
  'cls-culprits-insight': 'layout-shift',
  'layout-shifts': 'layout-shift',
  'unsized-images': 'layout-shift',
  'non-composited-animations': 'layout-shift',
  'document-latency-insight': 'document',
  'server-response-time': 'document',
  redirects: 'document',
  'modern-http-insight': 'document',
  'viewport-insight': 'document',
  'cache-insight': 'cache',
  'bf-cache': 'cache',
  'network-dependency-tree-insight': 'network-chain',
  'mainthread-work-breakdown': 'main-thread',
  'bootup-time': 'main-thread',
  'long-tasks': 'main-thread',
  'dom-size-insight': 'main-thread',
  'forced-reflow-insight': 'main-thread',
  'inp-breakdown-insight': 'main-thread',
};

/** The audits of the accessibility, best practices, SEO and agentic browsing categories. */
const REPORT_ONLY = [
  'accesskeys', 'agent-accessibility-tree', 'ard-schema', 'aria-allowed-attr', 'aria-allowed-role',
  'aria-command-name', 'aria-conditional-attr', 'aria-deprecated-role', 'aria-dialog-name', 'aria-hidden-body',
  'aria-hidden-focus', 'aria-input-field-name', 'aria-meter-name', 'aria-progressbar-name', 'aria-prohibited-attr',
  'aria-required-attr', 'aria-required-children', 'aria-required-parent', 'aria-roles', 'aria-text',
  'aria-toggle-field-name', 'aria-tooltip-name', 'aria-treeitem-name', 'aria-valid-attr', 'aria-valid-attr-value',
  'autocomplete-valid', 'baseline', 'button-name', 'bypass', 'canonical', 'charset', 'clickjacking-mitigation',
  'color-contrast', 'crawlable-anchors', 'csp-xss', 'custom-controls-labels', 'custom-controls-roles',
  'definition-list', 'deprecations', 'dlitem', 'doctype', 'document-title', 'duplicate-id-aria', 'empty-heading',
  'errors-in-console', 'focus-traps', 'focusable-controls', 'form-field-multiple-labels', 'frame-title',
  'geolocation-on-start', 'has-hsts', 'heading-order', 'hreflang', 'html-has-lang', 'html-lang-valid',
  'html-xml-lang-mismatch', 'http-status-code', 'identical-links-same-purpose', 'image-alt', 'image-aspect-ratio',
  'image-redundant-alt', 'image-size-responsive', 'input-button-name', 'input-image-alt', 'inspector-issues',
  'interactive-element-affordance', 'is-crawlable', 'is-on-https', 'js-libraries', 'label',
  'label-content-name-mismatch', 'landmark-one-main', 'link-in-text-block', 'link-name', 'link-text', 'list',
  'listitem', 'llms-txt', 'logical-tab-order', 'managed-focus', 'meta-description', 'meta-refresh', 'meta-viewport',
  'notification-on-start', 'object-alt', 'offscreen-content-hidden', 'origin-isolation', 'paste-preventing-inputs',
  'presentation-role-conflict', 'redirects-http', 'robots-txt', 'select-name', 'skip-link', 'structured-data',
  'svg-img-alt', 'tabindex', 'table-duplicate-name', 'table-fake-caption', 'target-size', 'td-has-header',
  'td-headers-attr', 'th-has-data-cells', 'third-party-cookies', 'trusted-types-xss', 'use-landmarks', 'valid-lang',
  'valid-source-maps', 'video-caption', 'visual-order-follows-dom', 'webmcp-form-coverage',
  'webmcp-registered-tools', 'webmcp-schema-validity',
] as const;

/** Every audit id of Lighthouse 13.7.0 with its hint id. */
export const AUDIT_HINTS: Readonly<Record<string, HintId>> = Object.freeze({
  ...PERFORMANCE,
  ...Object.fromEntries(REPORT_ONLY.map((id) => [id, 'report-only' as const])),
});

/** The hint id of an audit, or undefined for an audit that the catalogue does not know. */
export function hintOf(audit: string): HintId | undefined {
  return Object.hasOwn(AUDIT_HINTS, audit) ? AUDIT_HINTS[audit] : undefined;
}
