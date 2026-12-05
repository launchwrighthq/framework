export interface DomainModule {
  name: string;
  /** The module folder, project-relative with `/` separators. */
  dir: string;
  /** The host folder, such as `apps/api`. */
  host: string;
  language: 'ts' | 'py';
  /** The entry file, project-relative. */
  entry: string;
  uses: string[];
  /** The schema files that the module owns. Without the key: the module name. */
  tables: string[];
  reads: string[];
}

export interface DomainFinding {
  /** The path relative to the project root, with `/` separators. */
  file: string;
  rule: string;
  message: string;
  /** A warning prints and keeps exit code 0. */
  level?: 'warning';
  /** What the finding is about, such as a module or a file. The baseline matches on it. */
  target?: string;
}

export interface DomainResult {
  findings: DomainFinding[];
  /** The findings that the baseline lists. */
  accepted: number;
}

export const MANIFEST = 'domain.toml';
