// The user agent checks that the bot verdict and the risk score share. No import, so the
// `checks` entry carries them without `http`.

/** HTTP clients and automation tools. A browser never sends these names. */
const AUTOMATION = [
  /\bcurl\//i,
  /\bwget\//i,
  /python-requests|python-urllib|aiohttp|httpx|\bscrapy\b/i,
  /\bgo-http-client\b/i,
  /^java\/|apache-httpclient|okhttp/i,
  /libwww-perl|\bphp\/|guzzlehttp/i,
  /node-fetch|\baxios\/|\bundici\b/i,
  /headlesschrome|phantomjs|\bselenium\b|puppeteer|playwright|\bslimerjs\b/i,
  /^postmanruntime\/|^insomnia\/|^httpie\//i,
];

/** Search engine and social crawlers. They say who they are. */
const CRAWLERS = /googlebot|bingbot|duckduckbot|baiduspider|yandex(bot|images)|applebot|facebookexternalhit|twitterbot|linkedinbot|slackbot|discordbot|telegrambot|petalbot|ahrefsbot|semrushbot|gptbot|claudebot|ccbot|\bbot\b|crawler|spider/i;

/** True when the user agent names an HTTP library or a headless or automated browser. */
export function isAutomationAgent(userAgent: string): boolean {
  return AUTOMATION.some((re) => re.test(userAgent));
}

/** True when the user agent names a crawler. */
export function isCrawlerAgent(userAgent: string): boolean {
  return CRAWLERS.test(userAgent);
}
