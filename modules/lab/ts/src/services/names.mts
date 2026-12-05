// The name and value rules that the meta, answer and run schemas share. Python mirrors them in
// `services/models.py`, and the golden cases hold both sides to one rule.
import { z } from '@launchwrighthq/kernel';

/** An experiment slug and a variant id: lowercase words joined by `-`. No date, no dot. */
export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const SLUG_MAX = 48;

/** A UTC time with seconds and an optional fraction, as `new Date().toISOString()` writes it. */
export const ISO_TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;

export const SHA256_RE = /^[0-9a-f]{64}$/;

/** A relative path with no empty segment and no segment that starts with a dot. */
export const REL_PATH_RE = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*(\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$/;

/** Text with at least one character that is not white space. */
export const TEXT_RE = /\S/;

/** Matches a slug that holds a date: four, two and two digits joined by `-`, or eight digits. */
export const SLUG_DATE_RE = /(?:^|-)(?:\d{4}-\d{2}-\d{2}|\d{8})(?:-|$)/;

/** An experiment slug: `SLUG_RE`, 48 characters at most, and no date. */
export const slug = z
  .string()
  .max(SLUG_MAX)
  .regex(SLUG_RE)
  .regex(/^(?!(?:.*-)?(?:\d{4}-\d{2}-\d{2}|\d{8})(?:-|$))/, 'a slug holds no date: the list orders experiments by their last git change');
export const variantId = z.string().max(SLUG_MAX).regex(SLUG_RE);
export const text = z.string().regex(TEXT_RE);
