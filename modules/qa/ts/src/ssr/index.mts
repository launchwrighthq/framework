// Submodule ssr of qa: `lw qa ssr`, the parity check of server-rendered pages. Each page is
// compared with scripts off and hydrated, at a phone and a desktop width.
export { compareRaw, comparePngs, decodePng, CHANNEL_TOLERANCE, type Difference, type RawImage, type Rect } from './services/compare.mts';
export { default as ssrCommand, parseSsrArgs, runSsrCheck, type SsrArgs, type SsrDeps } from './services/command.mts';
export { qaSsrExtension } from './services/extension.mts';
export { miniLaunch, type MiniLaunchOptions } from './services/mini-launch.mts';
export { CLIENT_ONLY_ATTR, HYDRATED_MARK, SESSION_GATE_ATTR, VOLATILE_ATTR } from './services/page-scripts.mts';
export { type MiniLaunch, probeUrl, type ProbeOptions, type ProbeOutcome, resizedBoxes } from './services/probe.mts';
export { type ParityReport, parityReport, reportLines, writeReport } from './services/report.mts';
export { DEFAULT_WIDTHS, type ParityOptions, runParity, type UrlResult, urlSlug, VIEWPORT_HEIGHT } from './services/run.mts';
export { bundlePages, openQaServer, type OpenQaServerOptions, type QaServer } from './services/serve.mts';
export { hasParams, type PageFacts, type PageRoute, parityTargets, type ParityTarget, routesOfApp, type TargetOptions, type TargetStatus, underBase } from './services/targets.mts';
export { MAX_DIFF_RATIO, type ProbeFacts, type Resize, type Verdict, verdictOf } from './services/verdict.mts';
