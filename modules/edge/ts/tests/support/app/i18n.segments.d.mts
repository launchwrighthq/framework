// Types of the module that `lw i18n segments` writes.
export declare const SUPPORTED_LOCALES: readonly string[];
export declare const DEFAULT_LOCALE: string;
export declare const RTL_LOCALES: readonly string[];
export declare function localeSegment(locale: string): string | undefined;
export declare function localeFromSegment(segment: unknown): string | undefined;
export declare function allLocaleSegments(): Array<{ locale: string; segment: string }>;
