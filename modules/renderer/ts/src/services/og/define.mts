// Defines an og template and its 1600x900 variant from one render function.
import { z } from '@launchwrighthq/kernel';
import { defineTemplate, type RenderNode, type Template, type TemplateContext } from '../template.mts';

/** The size of the wide variant: 1600x900 (16:9), for X, LinkedIn and chat apps that show a large card. */
export const WIDE = { width: 1600, height: 900 } as const;

/** The version of every library template. Change it when a drawing changes, so the hashes and URLs change. */
export const OG_VERSION = '1';

/**
 * Defines the template `id` at 1200x630 and, with `wide`, the template `<id>.wide` at 1600x900.
 * Both take the same props and draw with the same function.
 */
export function ogTemplate<S extends z.ZodRawShape>(
  id: string,
  shape: S,
  render: (props: z.output<z.ZodObject<S>>, ctx: TemplateContext) => Promise<RenderNode>,
  opts: { wide?: boolean } = {},
): Template<z.output<z.ZodObject<S>>>[] {
  const schema = z.object(shape) as unknown as z.ZodType<z.output<z.ZodObject<S>>>;
  const base = defineTemplate({ id, version: OG_VERSION, size: 'og', schema, render });
  if (opts.wide !== true) return [base];
  return [base, defineTemplate({ id: `${id}.wide`, version: OG_VERSION, size: WIDE, schema, render })];
}
