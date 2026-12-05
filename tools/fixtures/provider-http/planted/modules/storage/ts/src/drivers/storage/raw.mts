// A planted driver of a module outside the first five provider modules.
export async function head(url: string): Promise<number> {
  const res = await fetch(url, { method: 'HEAD' });
  return res.status;
}
