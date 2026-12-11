// Disposable email domains: the bundled data file, a project file, and the list format of
// `lw abuse disposable update`.
import { readFileSync } from 'node:fs';
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';

/** The data file that ships with the module. `lw abuse disposable update` writes it by default. */
export const BUNDLED_LIST = new URL('./disposable-domains.txt', import.meta.url);

/** The public list (CC0) that the update command downloads when `--from` is absent. */
export const DEFAULT_LIST_URL =
  'https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/main/disposable_email_blocklist.conf';

const DOMAIN = /^(?=.{3,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** True for a lower case domain name with two labels or more. */
export function isDomainName(text: string): boolean {
  return DOMAIN.test(text);
}

/** The domains of a list file: one per line, `#` starts a comment line, empty lines skip. */
export function parseList(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim().toLowerCase())
    .filter((line) => line !== '' && !line.startsWith('#'));
}

/**
 * The text of a list file: a header that names `source`, then each domain once, sorted, one per
 * line. Throws `abuse.disposable.invalid` for a line that is not a domain, and
 * `abuse.disposable.short` for fewer than `minDomains` domains (a broken download).
 */
export function renderList(upstream: string, source: string, minDomains = 1000): string {
  const domains = new Set<string>();
  for (const line of parseList(upstream)) {
    if (!isDomainName(line)) {
      throw new LaunchwrightError('abuse.disposable.invalid', `The list from ${source} has a line that is not a domain: ${JSON.stringify(line.slice(0, 80))}`, {
        context: { source },
      });
    }
    domains.add(line);
  }
  if (domains.size < minDomains) {
    throw new LaunchwrightError('abuse.disposable.short', `The list from ${source} has ${domains.size} domains, under ${minDomains}. The download is probably broken.`, {
      context: { source, count: domains.size, minDomains },
    });
  }
  return [
    '# Disposable email domains, from the public disposable-email-domains list (CC0).',
    `# Source: ${source}`,
    '# Written by `lw abuse disposable update`. Do not edit by hand.',
    ...[...domains].sort(),
    '',
  ].join('\n');
}

/** The domain and each parent with two labels or more: `a.b.c` gives `a.b.c`, `b.c`. */
export function withParents(domain: string): string[] {
  const labels = domain.split('.').filter((l) => l !== '');
  return labels.slice(0, -1).map((_, i) => labels.slice(i).join('.'));
}

/** The domain part of an address, trimmed and lower case. Empty when there is no `@`. */
export function domainOf(address: string): string {
  const at = address.lastIndexOf('@');
  return at === -1 ? '' : address.slice(at + 1).trim().toLowerCase().replace(/\.$/, '');
}

export interface DisposableOptions {
  /** The list file. Absent: the bundled list. */
  file?: string | URL | undefined;
  /** More domains that count as disposable. */
  extra?: readonly string[];
  /** Domains that never count, with their subdomains. */
  allow?: readonly string[];
}

/** A disposable-domain list. It reads its file once, at the first check. */
export class DisposableDomains {
  private listed: ReadonlySet<string> | undefined;
  private readonly allowed: ReadonlySet<string>;

  constructor(private readonly opts: DisposableOptions = {}) {
    this.allowed = new Set((opts.allow ?? []).map((d) => d.toLowerCase()));
  }

  /** The number of domains on the list, without `extra`. */
  get size(): number {
    return this.list().size;
  }

  /**
   * True when the domain, or a parent domain, is on the list or in `extra`, and neither it nor a
   * parent is in `allow`. `mail.mailinator.com` counts because `mailinator.com` is listed.
   */
  isDisposable(domain: string): boolean {
    const names = withParents(domain.trim().toLowerCase().replace(/\.$/, ''));
    if (names.length === 0 || names.some((n) => this.allowed.has(n))) return false;
    const list = this.list();
    const extra = this.opts.extra ?? [];
    return names.some((n) => list.has(n) || extra.includes(n));
  }

  /** `isDisposable` of the domain of an email address. False for a text without `@`. */
  isDisposableEmail(address: string): boolean {
    const domain = domainOf(address);
    return domain !== '' && this.isDisposable(domain);
  }

  private list(): ReadonlySet<string> {
    if (this.listed) return this.listed;
    const file = this.opts.file ?? BUNDLED_LIST;
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch (cause) {
      throw new LaunchwrightError('abuse.disposable.read', `Cannot read the disposable-domain list ${String(file)}.`, { cause, context: { file: String(file) } });
    }
    this.listed = new Set(parseList(text));
    return this.listed;
  }
}

let bundled: DisposableDomains | undefined;

/** True when `domain` or a parent domain is on the bundled list. Config of `abuse` does not apply. */
export function isDisposable(domain: string): boolean {
  bundled ??= new DisposableDomains();
  return bundled.isDisposable(domain);
}
